#embedding query result takes result as input and returns embedquery
from sentence_transformers import SentenceTransformer




model = SentenceTransformer("BAAI/bge-m3")
def create_embed(result):
    parts = [f"Product: {result.semantic_query}"]

    if result.brand:
        parts.append(f"Brand: {result.brand}")

    if result.category:
        parts.append(f"Category: {result.category}")

    if result.pack_size is not None:
        parts.append(f"Pack size: {result.pack_size} {result.unit or ''}")

    query_text = "\n".join(parts)


    query_embedding = model.encode(
        query_text,
        normalize_embeddings=True
    )

    
    return(query_embedding)

def create_newemb(result):
    product_query_embedding = model.encode(
    result.semantic_query,
    normalize_embeddings=True
    )

    brand_query_embedding = None

    if result.brand:
        brand_query_embedding = model.encode(
        result.brand,
        normalize_embeddings=True
    )
    return(product_query_embedding,brand_query_embedding)
