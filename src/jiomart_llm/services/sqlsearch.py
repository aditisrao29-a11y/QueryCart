#takes embed query as input and gives rows
from .configset import getconn

def search(result,query_embedding):

    conn=getconn()
    sql = """
    SELECT
        p.id,
        p.name,
        p.brand,
        c.name AS category,
        p.pack_size,
        p.unit,
        p.mrp,
        p.embedding <=> %s AS distance

    FROM products p
    JOIN categories c
    ON p.category_id = c.id

    WHERE p.embedding IS NOT NULL
    """

    params = [query_embedding]

    #apply sql filters
    if result.brand:
        sql += " AND p.brand ILIKE %s"
        params.append(f"%{result.brand}%")

    if result.category:
        sql += " AND c.name ILIKE %s"
        params.append(result.category)

    if result.min_price is not None:
        sql += " AND p.mrp >= %s"
        params.append(result.min_price)

    if result.max_price is not None:
        sql += " AND p.mrp <= %s"
        params.append(result.max_price)

    if result.pack_size is not None:
        sql += " AND p.pack_size = %s"
        params.append(result.pack_size)

    if result.unit:
        sql += " AND p.unit ILIKE %s"
        params.append(result.unit)

    sql += """
    ORDER BY
        CASE
            WHEN p.name ILIKE %s THEN 0
            ELSE 1
        END,
        distance ASC
    LIMIT 15
    """

    params.append(f"%{result.semantic_query}%")

    params.append(query_embedding) 

    #print rows
    rows = conn.execute(sql, params).fetchall()
    conn.close()
    
    return(rows)


from .configset import getconn

def searched(result, product_query_embedding, brand_query_embedding=None):

    conn = getconn()

    # Calculate combined distance
    if brand_query_embedding is not None:
        score_sql = """
            (
                0.75 * (p.product_embedding <=> %s)
                +
                0.25 * COALESCE(
                    p.brand_embedding <=> %s,
                    2.0
                )
            )
        """
        params = [product_query_embedding, brand_query_embedding]

    else:
        score_sql = "(p.product_embedding <=> %s)"
        params = [product_query_embedding]

    sql = f"""
        SELECT
            p.id,
            p.name,
            p.brand,
            c.name AS category,
            p.pack_size,
            p.unit,
            p.mrp,
            {score_sql} AS distance

        FROM products p
        JOIN categories c
        ON p.category_id = c.id

        WHERE p.product_embedding IS NOT NULL
    """

    # SQL filters

    if result.category:
        sql += " AND c.name ILIKE %s"
        params.append(f"%{result.category}%")

    if result.min_price is not None:
        sql += " AND p.mrp >= %s"
        params.append(result.min_price)

    if result.max_price is not None:
        sql += " AND p.mrp <= %s"
        params.append(result.max_price)

    if result.pack_size is not None:
        sql += " AND p.pack_size = %s"
        params.append(result.pack_size)

    if result.unit:
        sql += " AND p.unit ILIKE %s"
        params.append(result.unit)

    sql += """
        ORDER BY distance ASC
        LIMIT 15
    """

    rows = conn.execute(sql, params).fetchall()

    conn.close()

    return rows


