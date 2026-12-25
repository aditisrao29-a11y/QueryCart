import hashlib
import html

import streamlit as st

from jiomart_llm.main import search_pipeline
from jiomart_llm.services.voice_assist import transcribe_audio

st.set_page_config(page_title="QuickCart", page_icon="🛒", layout="wide")

# Must match the column order of the SELECT in services/sqlsearch.py
COLUMNS = ["id", "product_name", "brand", "category",
           "pack_size", "unit", "mrp", "distance"]

st.markdown("""
<style>
@import url('https://fonts.googleapis.com/css2?family=Figtree:wght@400;500;600;700&display=swap');

[data-testid="stAppDeployButton"] { display: none; }
.block-container { max-width: 900px; padding-top: 3.5rem; }

.qc-title, .qc-sub, .qc-card, .qc-summary {
    font-family: 'Figtree', system-ui, -apple-system, sans-serif;
}
.qc-title { font-size: 2.4rem; font-weight: 700; margin: 0; line-height: 1.1; }
.qc-sub { margin: 6px 0 22px; opacity: .7; font-size: 1.05rem; }
.qc-summary { font-size: 1.05rem; font-weight: 600; }

/* Product row: details on the left, the price per kg/litre a buyer compares on at the right */
.qc-card {
    border: 1px solid rgba(128,128,128,.3);
    border-radius: 10px;
    padding: 16px 20px;
    margin-bottom: 12px;
    display: flex;
    flex-wrap: wrap;
    justify-content: space-between;
    align-items: center;
    gap: 12px 24px;
}
.qc-left { flex: 1 1 280px; min-width: 0; }
.qc-right { flex: 0 0 auto; text-align: right; }
.qc-brand { font-weight: 600; font-size: .85rem; opacity: .7; }
.qc-name { font-weight: 600; font-size: 1.1rem; line-height: 1.3; margin: 2px 0 8px; }
.qc-chip {
    display: inline-block;
    border-radius: 4px;
    padding: 1px 8px;
    font-size: .8rem;
    background: rgba(224,161,0,.2);
    margin-right: 10px;
}
.qc-size { font-size: .92rem; opacity: .75; }
.qc-ppu { font-size: 1.65rem; font-weight: 700; line-height: 1.1; }
.qc-ppu span { font-size: .88rem; font-weight: 500; opacity: .7; }
.qc-pack { font-size: .92rem; opacity: .85; margin-top: 2px; }
.qc-match { font-size: .78rem; opacity: .55; margin-top: 6px; }

.qc-rank {
    display: inline-block;
    font-size: .75rem;
    font-weight: 600;
    border-radius: 4px;
    padding: 0 7px;
    margin-right: 8px;
    background: rgba(128,128,128,.18);
}
/* The item the buyer is looking at right now */
.qc-card.qc-focus { border: 2px solid #E0A100; background: rgba(224,161,0,.09); }
.qc-focus .qc-rank { background: #E0A100; color: #1b1400; }
.qc-focus .qc-name { font-size: 1.28rem; }
.qc-also {
    font-family: 'Figtree', system-ui, -apple-system, sans-serif;
    font-size: .92rem; font-weight: 600; opacity: .65; margin: 22px 0 10px;
}
/* Product cards */
.st-key-selected_product button,
[class*="st-key-product_card_"] button {
    width: 100%;
    min-height: 125px;
    height: auto;
    border-radius: 12px;
    padding: 18px 22px;
    text-align: left;
    background: white;
    color: #303030;
    border: 1px solid rgba(128,128,128,.35);
    box-shadow: none;
    transition: all .2s ease;
}

/* Hover effect */
[class*="st-key-product_card_"] button:hover {
    border-color: #E0A100;
    background: #FFFCF3;
    color: #303030;
}

/* Selected product */
.st-key-selected_product button {
    border: 2px solid #E0A100;
    background: rgba(224,161,0,.09);
    color: #303030;
}

/* Selected product hover */
.st-key-selected_product button:hover {
    border: 2px solid #E0A100;
    background: rgba(224,161,0,.14);
    color: #303030;
}
</style>
""", unsafe_allow_html=True)

# ---------- state ----------
for key, default in {"query": "", "do_search": False, "results": None,
                     "searched_for": "", "last_audio": None, "notice": None,
                     "focus": 0}.items():
    st.session_state.setdefault(key, default)


def trigger_search():
    """Runs when the user presses Enter or clicks Search."""
    st.session_state.do_search = True
    st.session_state.notice = None


def go_next():
    last = len(st.session_state.results or []) - 1
    st.session_state.focus = min(st.session_state.focus + 1, max(last, 0))


def go_prev():
    st.session_state.focus = max(st.session_state.focus - 1, 0)
def select_product(idx):
    st.session_state.focus = idx


def per_unit(price, size, unit):
    """Return (price per kg or litre, label), or None when it doesn't apply."""
    u = (unit or "").strip().lower()
    if not size:
        return None
    if u == "kg":
        return price / size, "kg"
    if u in ("g", "gm", "gram", "grams"):
        return price / (size / 1000), "kg"
    if u in ("l", "litre", "liter", "litres", "liters"):
        return price / size, "litre"
    if u == "ml":
        return price / (size / 1000), "litre"
    return None


def normalise(row):
    item = dict(zip(COLUMNS, row))
    item["mrp"] = float(item["mrp"])
    item["pack_size"] = float(item["pack_size"]) if item["pack_size"] is not None else None
    ppu = per_unit(item["mrp"], item["pack_size"], item["unit"])
    item["ppu"], item["ppu_label"] = ppu if ppu else (None, None)
    item["match"] = min(1.0, max(0.0, 1 - float(item["distance"])))
    return item


def card_html(p, rank, total, focused=False):
    esc = html.escape
    size = f"{p['pack_size']:g} {esc(p['unit'] or '')}".strip() if p["pack_size"] else ""
    if p["ppu"] is not None:
        headline = f"₹{p['ppu']:,.2f} <span>per {p['ppu_label']}</span>"
        pack_line = f"₹{p['mrp']:,.2f} per pack"
    else:
        headline = f"₹{p['mrp']:,.2f} <span>per pack</span>"
        pack_line = "&nbsp;"
    if focused:
        tag = "Best match" if rank == 1 else f"#{rank} of {total}"
    else:
        tag = f"#{rank}"
    css = "qc-card qc-focus" if focused else "qc-card"
    return (
        f'<div class="{css}">'
        '<div class="qc-left">'
        f'<div class="qc-brand"><span class="qc-rank">{tag}</span>{esc(str(p["brand"] or ""))}</div>'
        f'<div class="qc-name">{esc(str(p["product_name"]))}</div>'
        f'<span class="qc-chip">{esc(str(p["category"] or ""))}</span>'
        f'<span class="qc-size">{size}</span>'
        '</div>'
        '<div class="qc-right">'
        f'<div class="qc-ppu">{headline}</div>'
        f'<div class="qc-pack">{pack_line}</div>'
        f'<div class="qc-match">{p["match"]:.0%} match</div>'
        '</div>'
        '</div>'
    )


# ---------- header ----------
st.markdown('<h1 class="qc-title">QuickCart</h1>'
            '<p class="qc-sub">Wholesale groceries. Type what you need, or say it.</p>',
            unsafe_allow_html=True)

# ---------- search bar ----------
text_col, mic_col, btn_col = st.columns([7, 1.5, 1.2], vertical_alignment="bottom")

with mic_col:
    with st.popover("🎙️ Speak", use_container_width=True):
        audio = st.audio_input("Press the mic, say what you need, then press stop",
                               key="voice")

# Voice handling runs before the text box is created, so it can fill it in.
if audio is not None:
    audio_hash = hashlib.sha256(audio.getvalue()).hexdigest()
    if audio_hash != st.session_state.last_audio:
        st.session_state.last_audio = audio_hash      # remember it even if nothing was heard
        with st.spinner("Listening..."):
            heard = transcribe_audio(audio)
        if heard:
            st.session_state.query = heard
            st.session_state.do_search = True
            st.session_state.notice = ("heard", heard)
        else:
            st.session_state.notice = ("silent", "")

with text_col:
    st.text_input("Search", key="query", on_change=trigger_search,
                  placeholder="Try: 5 kg toor dal under ₹900",
                  label_visibility="collapsed")

with btn_col:
    st.button("Search", type="primary", use_container_width=True,
              on_click=trigger_search)

notice = st.session_state.notice
if notice and notice[0] == "heard":
    st.caption(f"Heard: “{notice[1]}”. Edit the text above if that is not right.")
elif notice and notice[0] == "silent":
    st.warning("I couldn't hear anything. Press the mic, speak, then press stop.")

# ---------- run the search ----------
if st.session_state.do_search:
    st.session_state.do_search = False
    q = st.session_state.query.strip()
    if q:
        try:
            with st.spinner("Searching products..."):
                rows = search_pipeline(q)
            st.session_state.results = [normalise(r) for r in rows]
            st.session_state.searched_for = q
            st.session_state.focus = 0
        except Exception as e:
            st.session_state.results = None
            st.error(f"The search failed: {e}")

# ---------- results ----------
# ---------- results ----------
results = st.session_state.results

if results is not None:
    if not results:
        st.info("No products matched. Try fewer words, or remove the price limit.")

    else:
        total = len(results)
        focus = min(max(st.session_state.focus, 0), total - 1)
        st.session_state.focus = focus

        st.markdown(
            f'<div class="qc-summary">{total} products for '
            f'“{html.escape(st.session_state.searched_for)}”</div>',
            unsafe_allow_html=True
        )

        for idx, p in enumerate(results):

            size = f"{p['pack_size']:g} {p['unit'] or ''}".strip()

            if p["ppu"] is not None:
                price = f"₹{p['ppu']:,.2f} per {p['ppu_label']}"
            else:
                price = f"₹{p['mrp']:,.2f} per pack"

            selected = idx == focus

            label = (
                f"{'SELECTED' if selected else f'#{idx + 1}'}"
                f"  ·  **{p['brand']}**\n\n"
                f"**{p['product_name']}**\n\n"
                f"{p['category']}  ·  {size}  ·  {price}"
            )

            with st.container(
                key="selected_product" if selected else f"product_card_{idx}"
            ):
                st.button(
                    label,
                    key=f"product_{idx}",
                    type="secondary",
                    use_container_width=True,
                    on_click=select_product,
                    args=(idx,)
                )