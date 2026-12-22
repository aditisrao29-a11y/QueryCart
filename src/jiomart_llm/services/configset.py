import psycopg
from pgvector.psycopg import register_vector
import os
from dotenv import load_dotenv
load_dotenv()
password = os.getenv("PGPASS")
def getconn():
    DB = f"host=localhost port=5432 dbname=b2b user=postgres password={password}"

    conn = psycopg.connect(DB)
    register_vector(conn)
    return conn

