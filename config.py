import os
from dotenv import load_dotenv

load_dotenv()

class Config:
    # Security
    SECRET_KEY = os.getenv("SECRET_KEY", "change-this-in-production")

    # MongoDB
    MONGO_URI = os.getenv("MONGO_URI")
    MONGO_DB_NAME = os.getenv("MONGO_DB_NAME", "grocery_ecom")

    # Wasender WhatsApp webhook (optional)
    WASENDER_API_KEY = os.getenv("WASENDER_API_KEY")
    WASENDER_INSTANCE_ID = os.getenv("WASENDER_INSTANCE_ID")

    # Admin login
    ADMIN_USERNAME = os.getenv("ADMIN_USERNAME", "admin")
    ADMIN_PASSWORD = os.getenv("ADMIN_PASSWORD", "admin123")
