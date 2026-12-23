# AI-Powered Semantic Product Search

An LLM-powered product search system that understands natural-language queries and retrieves relevant products using semantic embeddings, vector similarity, and structured database filters.

The project aims to make product discovery more intuitive by allowing users to search using natural language instead of relying entirely on exact product names or keywords.

## 1. Project Overview

Traditional product search systems often depend on keyword matching. This can fail when users:

- Use regional-language terms or informal product names.
- Search using synonyms.
- Misspell product or brand names.
- Combine multiple conditions such as brand, category, price, and pack size in one query.

This project addresses these limitations using an LLM-based query understanding layer combined with semantic vector search.

## 2. Tech Stack

| Component            | Technology          |
| -------------------- | ------------------- |
| Programming language | Python              |
| LLM                  | Groq (GPT-OSS-120B) |
| LLM framework        | LangChain           |
| Structured output    | Pydantic            |
| Embedding model      | BAAI/bge-m3         |
| Database             | PostgreSQL          |
| Vector search        | pgvector            |
| Database connection  | Psycopg             |
| Configuration        | Python dotenv       |

## 3. System Architecture

```mermaid
flowchart TD
    A[User Query] --> B[LLM Query Understanding]
    B --> C[Pydantic Structured Output]
    C --> D[Query Embedding Generation]
    D --> E[Product Embedding]
    D --> F[Brand Embedding]
    E --> G[PostgreSQL + pgvector]
    F --> G
    C --> H[SQL Filters]
    H --> G
    G --> I[Similarity Score Calculation]
    I --> J[Ranked Product Results]
    J --> K[Frontend Display]
```

## 4. Current Workflow

### Step 1: Natural Language Query

The user enters a query in natural language.

Examples:

- "Show me Sagar tea options."
- "Find sugar under 100 rupees."
- "Mujhe namak ke options dikhao."
- "Show me 1 kg sugar."

### Step 2: LLM-Based Query Understanding

The user query is passed to an LLM through LangChain.

The LLM extracts structured information using a Pydantic model.

Example:

**Input:**

```text
Chai ke options batao 200rs ke ander
```

**Structured output:**

```python
Filters(
    semantic_query="tea",
    category="Beverages",
    brand="Sagar",
    min_price=None,
    max_price=200,
    pack_size=None,
    unit=None
)
```

The LLM separates product intent from brand, category, price, and pack-size information.

### Step 3: Query Embedding Generation

The BAAI/bge-m3 embedding model generates two separate query embeddings:

- **Product embedding:** Generated from `semantic_query`.
- **Brand embedding:** Generated from the extracted brand, if specified.

Product and brand embeddings are stored separately in PostgreSQL.

This separation allows product relevance and brand relevance to contribute independently to search ranking.

### Step 4: Semantic Vector Search

PostgreSQL with pgvector performs cosine distance comparisons between:

- Query product embedding and stored product embeddings.
- Query brand embedding and stored brand embeddings.

This enables semantic matching instead of depending entirely on exact text matches.

### Step 5: Structured SQL Filtering

Additional constraints are applied through SQL:

- Category
- Minimum and maximum price
- Pack size
- Unit

These filters narrow down the candidate products before the final results are returned.

### Step 6: Hybrid Ranking

Product and brand distances are combined into a weighted ranking score.

Initial scoring formula:

[
D = 0.75D\_{\text{product}} + 0.25D\_{\text{brand}}
]

Where:

- (D\_{\text{product}}) represents product cosine distance.
- (D\_{\text{brand}}) represents brand cosine distance.
- Lower combined distance indicates a better match.

The weights are initial experimental values and can be tuned based on retrieval performance.

When no brand is specified, ranking uses product distance alone.

### Step 7: Product Results

Products are sorted by their combined distance and the top matching results are returned to the frontend.

The intended interface highlights the best-matching product.

## 5. Database Design

The system uses PostgreSQL with pgvector.

### Products

Relevant columns:

| Column            | Description                   |
| ----------------- | ----------------------------- |
| id                | Unique product identifier     |
| name              | Product name                  |
| brand             | Product brand                 |
| category_id       | Category reference            |
| pack_size         | Product quantity              |
| unit              | Quantity unit                 |
| mrp               | Maximum retail price          |
| product_embedding | Product vector representation |
| brand_embedding   | Brand vector representation   |

### Categories

Stores product categories and their relationships with products.

The `category_id` column in the products table references the categories table.

## 6. Current Implementation Status

- [x] PostgreSQL database setup
- [x] pgvector extension setup
- [x] Product and brand embedding generation
- [x] LLM-based query understanding
- [x] Structured output using Pydantic
- [x] Separate product and brand query embeddings
- [x] Semantic vector search
- [x] SQL-based product filtering
- [x] Weighted product and brand ranking
- [ ] Frontend result-ranking improvements
- [ ] Speech-to-text integration
- [ ] Voice-based product search

## 7. Future Improvements

### Voice-Based Product Search

Integrate speech-to-text using Groq's `whisper-large-v3-turbo` model.

This will allow users to search for products through voice commands in Hindi, English, and Hinglish.

Proposed workflow:

```text
User Speech
    ↓
Speech-to-Text (Whisper)
    ↓
Transcribed Query
    ↓
LLM Query Understanding
    ↓
Semantic Product Search
    ↓
Ranked Product Results
```

### Other Improvements

- Improve semantic retrieval accuracy.
- Experiment with different product and brand ranking weights.
- Introduce similarity thresholds based on evaluation.
- Improve multilingual query understanding.
- Build a voice-enabled, user-friendly shopping interface.
- Explore location-aware product availability.

## 8. Project Goal

Build an intelligent product discovery system that understands how users naturally describe products and retrieves relevant results using a combination of LLM-based query understanding, semantic embeddings, and vector database search.
