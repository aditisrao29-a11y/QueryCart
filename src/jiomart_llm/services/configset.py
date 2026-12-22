import psycopg
from pgvector.psycopg import register_vector
import os
password = os.getenv("PGPASS")
def getconn():

    DB = "host=localhost port=5432 dbname=b2b user=postgres password={password}"
    conn = psycopg.connect(DB)
    register_vector(conn)
    return conn

