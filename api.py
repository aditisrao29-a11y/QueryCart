from fastapi import FastAPI
app=FastAPI()
@app.get("/")
def home():
    return {"message": "QuickCart API is running!"}


@app.get("/chat")
def chat():
    return {"message": "Chat API is running!"}