import os
import sqlite3
from datetime import datetime
from pymongo import MongoClient

BASE_DIR = os.path.abspath(os.path.join(os.path.dirname(__file__), ".."))
SQLITE_PATH = os.path.join(BASE_DIR, "instance", "database.db")

MONGO_URI = os.getenv("MONGO_URI")
MONGO_DB_NAME = os.getenv("MONGO_DB_NAME", "grocery_ecom")

if not MONGO_URI:
    raise SystemExit("MONGO_URI is not set. Export it before running this script.")

if not os.path.exists(SQLITE_PATH):
    raise SystemExit(f"SQLite database not found at {SQLITE_PATH}")

client = MongoClient(MONGO_URI)
mongo_db = client[MONGO_DB_NAME]
products_col = mongo_db["products"]
orders_col = mongo_db["orders"]

if products_col.estimated_document_count() > 0 or orders_col.estimated_document_count() > 0:
    raise SystemExit("MongoDB already has data. Aborting to avoid duplicates.")

conn = sqlite3.connect(SQLITE_PATH)
conn.row_factory = sqlite3.Row
cur = conn.cursor()


def parse_datetime(value):
    if value is None:
        return None
    if isinstance(value, datetime):
        return value
    if isinstance(value, (int, float)):
        try:
            return datetime.fromtimestamp(value)
        except Exception:
            return None
    if isinstance(value, str):
        try:
            return datetime.fromisoformat(value)
        except Exception:
            return None
    return None


# Migrate products
cur.execute("SELECT * FROM products")
product_rows = cur.fetchall()
products_to_insert = []
for row in product_rows:
    row_dict = dict(row)
    products_to_insert.append({
        "name": row_dict.get("name"),
        "price": float(row_dict.get("price") or 0),
        "description": row_dict.get("description"),
        "image_url": row_dict.get("image_url"),
        "unit": row_dict.get("unit") or "per piece",
        "category": row_dict.get("category") or "General",
        "is_active": bool(row_dict.get("is_active", 1)),
        "created_at": parse_datetime(row_dict.get("created_at")) or datetime.utcnow()
    })

if products_to_insert:
    products_col.insert_many(products_to_insert)


# Migrate orders
cur.execute("SELECT * FROM orders")
order_rows = cur.fetchall()
orders_to_insert = []
for row in order_rows:
    row_dict = dict(row)
    orders_to_insert.append({
        "customer_name": row_dict.get("customer_name"),
        "phone": row_dict.get("phone"),
        "address": row_dict.get("address"),
        "order_details": row_dict.get("order_details"),
        "categories": row_dict.get("categories"),
        "total_amount": row_dict.get("total_amount"),
        "order_source": row_dict.get("order_source") or "website",
        "payment_status": row_dict.get("payment_status") or "pending",
        "order_status": row_dict.get("order_status") or "new",
        "created_at": parse_datetime(row_dict.get("created_at")) or datetime.utcnow()
    })

if orders_to_insert:
    orders_col.insert_many(orders_to_insert)

conn.close()
print("Migration complete.")
