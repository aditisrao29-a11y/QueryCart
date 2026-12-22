
from jiomart_llm.services.llm_service import extract_filters
from jiomart_llm.services.embedquery import create_embed
from jiomart_llm.services.sqlsearch import search


def search_pipeline(query):

    # Step 1: Extract structured filters
    filters = extract_filters(query)
    print("\nExtracted filters:", filters)

    # Step 2: Generate query embedding
    query_embedding = create_embed(filters)

    # Step 3: Search PostgreSQL
    products = search(filters, query_embedding)

    return products


if __name__ == "__main__":

    query = input("What product are you looking for? ")

    results = search_pipeline(query)

    print("\nSearch Results:\n")

    for product in results:
        print(product)
        print("-------------------------")
