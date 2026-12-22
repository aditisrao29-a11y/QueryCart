product_text = f"""
Product: {name}
Brand: {brand}
Category: {category}
Pack size: {size} {unit}
"""

embedding = model.encode(
    product_text,
    normalize_embeddings=True
)


conn.execute(
    """
    INSERT INTO products
    (name, brand, category_id, pack_size, unit, mrp, embedding)
    VALUES (%s, %s, %s, %s, %s, %s, %s)
    """,
    (name, brand, category_id, size, unit, mrp, embedding)
)