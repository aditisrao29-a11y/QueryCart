#use this to produce structured output takes query as input and gives output 
import os
from dotenv import load_dotenv
from langchain_core.prompts import ChatPromptTemplate
from langchain_core.messages import SystemMessage, HumanMessage 
from langchain_groq import ChatGroq
from typing import Optional
from pydantic import BaseModel, Field
from .configset import getconn


#loading model
load_dotenv()


llm=ChatGroq(model="openai/gpt-oss-120b")
conn=getconn()

rows = conn.execute(
    "SELECT id, name FROM categories"
).fetchall()

categories = [row[1] for row in rows]
conn.close()

prompt = ChatPromptTemplate.from_messages([
    ("system", f"""
    You are a product search query understanding assistant.

    Available database categories:
    {", ".join(categories)}

    Extract structured information from customer queries.

    Rules:
    1. Extract only the product identity and meaning into semantic_query.
    2. Convert semantic_query into English.
    3. Keep brand separate from semantic_query.
    4. Keep category separate from semantic_query.
    5. Remove brand, category, price, pack size and unit
       information from semantic_query.
    6. Extract brand only when specified by the customer.
    7. Extract category when specified or clearly identifiable.
    8. Extract minimum and maximum price when specified.
    9. Extract numeric pack size and its unit when specified.
    10. Do not invent brands or product attributes.
    11. Leave unspecified fields as None.
    12. Preserve the actual meaning of informal product names
        and regional-language queries.
    13. Keep semantic_query concise and suitable for
        product vector search.
    """),
    ("human", "{query}")
])


class Filters(BaseModel):
    semantic_query: str = Field(
        description="Clean product search phrase for semantic vector search"
    )

    category: Optional[str] = Field(
        default=None,
        description="Product category, if specified or clearly identifiable"
    )

    brand: Optional[str] = Field(
        default=None,
        description="Requested product brand"
    )

    min_price: Optional[float] = Field(
        default=None,
        description="Minimum product price, if specified"
    )

    max_price: Optional[float] = Field(
        default=None,
        description="Maximum product price, if specified"
    )

    pack_size: Optional[float] = Field(
        default=None,
        description="Requested numeric pack size, if specified"
    )

    unit: Optional[str] = Field(
        default=None,
        description="Pack size unit, such as ml, litre, g or kg"
    )

structured_llm = llm.with_structured_output(
    Filters,
    method="json_schema"
)

chain = prompt | structured_llm

def extract_filters(query: str):
    result = chain.invoke({"query": query})
    return result
#9.Keep brand separate from semantic_query.
#10.Remove brand, category, size and price information
#from semantic_query.