import streamlit as st
from jiomart_llm.main import search_pipeline

st.title("🛒 QuickCart")
st.write("Search grocery products using natural language")

query = st.text_input(
    "What are you looking for?",
    placeholder="Show me 5kg toor dal"
)

if st.button("Search") and query:

    with st.spinner("Searching products..."):

        products = search_pipeline(query)

        columns = [
            "id", "product_name", "brand", "category",
            "pack_size", "unit", "mrp", "distance"
        ]

        st.subheader(f"{len(products)} products found")

        cols = st.columns(3)

        for i, product in enumerate(products):

            item = dict(zip(columns, product))

            with cols[i % 3]:
                with st.container(border=True):

                    st.subheader(item["product_name"])
                    st.caption(item["brand"])
                    st.write(item["category"])
                    st.write(
                        f"{item['pack_size']} {item['unit']}"
                    )
                    st.markdown(f"### ₹{item['mrp']}")