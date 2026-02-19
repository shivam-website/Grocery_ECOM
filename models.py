from flask_sqlalchemy import SQLAlchemy
from datetime import datetime

db = SQLAlchemy()


class Product(db.Model):
    __tablename__ = "products"

    id = db.Column(db.Integer, primary_key=True)

    name = db.Column(db.String(100), nullable=False)
    price = db.Column(db.Float, nullable=False)

    description = db.Column(db.Text, nullable=True)
    image_url = db.Column(db.String(255), nullable=True)
    unit = db.Column(db.String(20), nullable=False, default="per piece")
    category = db.Column(db.String(50), nullable=False, default="General")

    # Admin control: show / hide product on customer website
    is_active = db.Column(db.Boolean, default=True)

    created_at = db.Column(db.DateTime, default=datetime.utcnow)


class Order(db.Model):
    __tablename__ = "orders"

    id = db.Column(db.Integer, primary_key=True)

    customer_name = db.Column(db.String(100), nullable=False)
    phone = db.Column(db.String(20), nullable=False)
    address = db.Column(db.Text, nullable=False)

    # Stored as readable text for WhatsApp/manual orders
    order_details = db.Column(db.Text, nullable=False)
    categories = db.Column(db.Text, nullable=True)

    total_amount = db.Column(db.Float, nullable=True)

    order_source = db.Column(db.String(20), default="website")
    payment_status = db.Column(db.String(20), default="pending")
    order_status = db.Column(db.String(30), default="new")

    created_at = db.Column(db.DateTime, default=datetime.utcnow)
