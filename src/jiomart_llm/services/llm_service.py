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

    Your task is to extract product information from customer queries.
    Available database categories:
    {", ".join(categories)}

    Rules:
    1. Extract the product intent into semantic_query.
    2. Extract brand, category, price and pack size when specified.
    3. Do not invent brands or product attributes.
    4. Leave unspecified fields as None.
    5. Remove price constraints and other filters from semantic_query.
    6. Keep semantic_query concise and suitable for vector search.
    7. If the customer asks for a product using informal language,
       preserve its actual meaning.
    8.Convert the customer's product query into English
    before assigning semantic_query, regardless of the
    language used by the customer.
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