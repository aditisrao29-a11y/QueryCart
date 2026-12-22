import psycopg
import random, psycopg
from datetime import date, timedelta

conn = psycopg.connect(
    host="localhost",
    dbname="b2b",
    user="postgres",
    password="2904",
    port=5432
)

print("Connected successfully!")

random.seed(42)
db = conn.cursor()
db.execute("""
DROP TABLE IF EXISTS order_items; DROP TABLE IF EXISTS orders;
DROP TABLE IF EXISTS pricing; DROP TABLE IF EXISTS inventory;
DROP TABLE IF EXISTS products; DROP TABLE IF EXISTS categories;
DROP TABLE IF EXISTS retailers;
CREATE TABLE categories(id INTEGER PRIMARY KEY, name TEXT UNIQUE, parent_id INTEGER REFERENCES categories(id));
CREATE TABLE products(id INTEGER PRIMARY KEY, name TEXT, brand TEXT, category_id INTEGER REFERENCES categories(id),
  pack_size NUMERIC, unit TEXT, mrp NUMERIC, search_keywords TEXT);
CREATE TABLE inventory(product_id INTEGER REFERENCES products(id), warehouse_pincode TEXT, stock_qty INTEGER,
  PRIMARY KEY(product_id, warehouse_pincode));
CREATE TABLE pricing(product_id INTEGER REFERENCES products(id), min_qty INTEGER, price_per_unit NUMERIC,
  PRIMARY KEY(product_id, min_qty));
CREATE TABLE retailers(id INTEGER PRIMARY KEY, shop_name TEXT, owner_name TEXT, phone TEXT, pincode TEXT, gstin TEXT);
CREATE TABLE orders(id INTEGER PRIMARY KEY, retailer_id INTEGER REFERENCES retailers(id), order_date TEXT,
  status TEXT, total_amount NUMERIC);
CREATE TABLE order_items(order_id INTEGER REFERENCES orders(id), product_id INTEGER REFERENCES products(id),
  qty INTEGER, unit_price NUMERIC);
""")

# category: (items as (name, keywords, price per kg/l/pack), pack sizes, unit)
catalog = {
 "Rice": ([("Basmati Rice","chawal rice basmati",95),("Sona Masoori Rice","chawal rice",60),("Kolam Rice","chawal rice",55)], [5,10,25], "kg"),
 "Flour": ([("Wheat Atta","atta gehu flour",42),("Maida","maida flour",40),("Besan","besan gram flour",95)], [1,5,10], "kg"),
 "Pulses": ([("Toor Dal","arhar tuvar dal",150),("Moong Dal","moong dal",120),("Chana Dal","chana dal",95)], [1,5,30], "kg"),
 "Edible Oil": ([("Sunflower Oil","tel oil",145),("Mustard Oil","sarson tel oil",170),("Groundnut Oil","moongfali tel oil",190)], [1,5,15], "l"),
 "Sugar & Salt": ([("Sugar","chini cheeni shakkar",46),("Jaggery","gud gur",70),("Iodised Salt","namak salt",22)], [1,5,25], "kg"),
 "Spices": ([("Turmeric Powder","haldi",240),("Chilli Powder","lal mirch",320),("Cumin Seeds","jeera",380)], [0.1,0.5,1], "kg"),
 "Beverages": ([("Tea","chai patti",400),("Instant Coffee","coffee",1400),("Drink Mix","sharbat juice powder",250)], [0.25,0.5,1], "kg"),
 "Cleaning": ([("Detergent Powder","surf washing powder",90),("Dishwash Liquid","bartan liquid",160),("Floor Cleaner","phenyl pocha",110)], [0.5,1,5], "pack"),
}
brands = ["Annapurna Demo","Desi Sample","Shakti Test","GreenLeaf Mock","Sagar Dummy"]

combos = []
for cid, (cat, (items, sizes, unit)) in enumerate(catalog.items(), 1):
    db.execute("INSERT INTO categories VALUES (%s,%s,NULL)", (cid, cat))
    combos += [(cid, i, s, unit, b) for i in items for s in sizes for b in brands]

# 100 products, spread across all categories
picked = []
for cid in range(1, 9):
    picked += random.sample([c for c in combos if c[0] == cid], 13 if cid <= 4 else 12)

pincodes = ["400703", "400705", "410210"]
price = {}
for pid, (cid, (name, kw, rate), size, unit, brand) in enumerate(picked, 1):
    mrp = round(rate * size * random.uniform(1.05, 1.2))
    label = f"{int(size*1000)}{'g' if unit=='kg' else 'ml'}" if size < 1 else f"{size}{unit}"
    if unit == "pack": label = f"{size} (pack size)"
    db.execute("INSERT INTO products VALUES (%s,%s,%s,%s,%s,%s,%s,%s)",
               (pid, f"{brand} {name} {label}", brand, cid, size, unit, mrp, kw))
    price[pid] = {q: round(mrp * f, 2) for q, f in [(1, .90), (10, .86), (50, .82)]}
    db.executemany("INSERT INTO pricing VALUES (%s,%s,%s)", [(pid, q, p) for q, p in price[pid].items()])
    db.executemany("INSERT INTO inventory VALUES (%s,%s,%s)",
                   [(pid, pin, random.choice([0] + [random.randint(10, 500)] * 9)) for pin in pincodes])

owners = ["Asha","Ravi","Imran","Meena","Suresh","Priya","John","Harpreet","Nitin","Farida"]
for rid in range(1, 21):
    db.execute("INSERT INTO retailers VALUES (%s,%s,%s,%s,%s,%s)",
               (rid, f"Demo Kirana {rid}", f"{random.choice(owners)} Sample",
                f"00000{rid:05d}", random.choice(pincodes), f"FAKEGSTIN{rid:06d}"))

dates = sorted(date(2026, 12, 20) - timedelta(days=random.randint(0, 180)) for _ in range(200))
for oid, d in enumerate(dates, 1):
    items = []
    for pid in random.sample(range(1, 101), random.randint(1, 6)):
        qty = random.choice([1, 2, 5, 10, 20, 50])
        unit_price = price[pid][max(q for q in price[pid] if q <= qty)]
        items.append((oid, pid, qty, unit_price))
    status = random.choice(["delivered"] * 8 + ["cancelled"]) if (date(2026, 12, 20) - d).days > 5 else "pending"
    total = round(sum(q * p for _, _, q, p in items), 2)
    db.execute("INSERT INTO orders VALUES (%s,%s,%s,%s,%s)", (oid, random.randint(1, 20), d.isoformat(), status, total))
    db.executemany("INSERT INTO order_items VALUES (%s,%s,%s,%s)", items)

conn.commit()
for t in ["categories","products","inventory","pricing","retailers","orders","order_items"]:
    print(t, db.execute(f"SELECT COUNT(*) FROM {t}").fetchone()[0])

print("\nLast order of retailer 1:")
for row in db.execute("""SELECT o.order_date, p.name, i.qty, i.unit_price FROM order_items i
    JOIN orders o ON o.id=i.order_id JOIN products p ON p.id=i.product_id
    WHERE o.id=(SELECT id FROM orders WHERE retailer_id=%s AND status!='cancelled'
                ORDER BY order_date DESC, id DESC LIMIT 1)""", (1,)):
    print(row)
conn.close()