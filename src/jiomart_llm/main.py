
from jiomart_llm.services.llm_service import extract_filters
from jiomart_llm.services.embedquery import create_newemb
from jiomart_llm.services.sqlsearch import searched


def search_pipeline(query):

    # Step 1: Extract structured filters
    filters = extract_filters(query)
    print("\nExtracted filters:", filters)

    # Step 2: Generate query embedding
    prod,brand= create_newemb(filters)
    

    # Step 3: Search PostgreSQL
    products = searched(filters,prod,brand )

    return products


if __name__ == "__main__":

    query = input("What product are you looking for? ")

    results = search_pipeline(query)

    print("\nSearch Results:\n")

    for product in results:
        print(product)
        print("-------------------------")
