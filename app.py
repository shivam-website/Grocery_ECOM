from flask import Flask, render_template, request, redirect, url_for, jsonify, session, abort
from config import Config
from datetime import datetime
from pymongo import MongoClient
from bson.objectid import ObjectId
from bson.errors import InvalidId


def create_app():
    app = Flask(__name__)
    app.config.from_object(Config)

    client = MongoClient(app.config["MONGO_URI"])
    mongo_db = client[app.config["MONGO_DB_NAME"]]
    products_col = mongo_db["products"]
    orders_col = mongo_db["orders"]
    customers_col = mongo_db["customers"]

    def to_object_id(id_str):
        try:
            return ObjectId(id_str)
        except (InvalidId, TypeError):
            return None

    def product_doc(doc):
        if not doc:
            return None
        doc["id"] = str(doc["_id"])
        doc["unit"] = doc.get("unit") or "per piece"
        doc["category"] = doc.get("category") or "General"
        return doc

    def order_doc(doc):
        if not doc:
            return None
        doc["id"] = str(doc["_id"])
        return doc

    def normalize_phone(value):
        if not value:
            return ""
        digits = "".join(ch for ch in str(value) if ch.isdigit())
        if digits.startswith("977"):
            return digits
        if len(digits) == 10 and digits.startswith("9"):
            return "977" + digits
        return digits

    # ---------------- HOME ----------------
    @app.route("/")
    def home():
        return redirect(url_for("store"))

    # ---------------- ADMIN LOGIN ----------------
    @app.route("/admin/login", methods=["GET", "POST"])
    def admin_login():
        if request.method == "POST":
            username = request.form.get("username")
            password = request.form.get("password")

            if (
                username == app.config["ADMIN_USERNAME"]
                and password == app.config["ADMIN_PASSWORD"]
            ):
                session["admin_logged_in"] = True
                return redirect(url_for("admin_dashboard"))

            return render_template("login.html", error="Invalid credentials")

        return render_template("login.html")

    # ---------------- ADMIN DASHBOARD ----------------
    @app.route("/admin")
    def admin_dashboard():
        if not session.get("admin_logged_in"):
            return redirect(url_for("admin_login"))

        products = [
            product_doc(p)
            for p in products_col.find({}).sort("created_at", -1)
        ]

        return render_template("admin.html", products=products)

    # ---------------- ADMIN CUSTOMERS PAGE ----------------
    @app.route("/admin/customers")
    def admin_customers():
        if not session.get("admin_logged_in"):
            return redirect(url_for("admin_login"))

        customers = list(customers_col.find({}).sort("created_at", -1))
        for c in customers:
            c["id"] = str(c["_id"])
        return render_template("admin_customers.html", customers=customers)

    # ---------------- ADD CUSTOMER ----------------
    @app.route("/admin/customer/add", methods=["POST"])
    def add_customer():
        if not session.get("admin_logged_in"):
            return redirect(url_for("admin_login"))

        phone = normalize_phone(request.form.get("phone"))
        customer = {
            "name": request.form.get("name"),
            "phone": phone,
            "address": request.form.get("address"),
            "created_at": datetime.utcnow()
        }
        customers_col.insert_one(customer)
        return redirect(url_for("admin_customers"))

    # ---------------- DELETE CUSTOMER ----------------
    @app.route("/admin/customer/delete/<customer_id>")
    def delete_customer(customer_id):
        if not session.get("admin_logged_in"):
            return redirect(url_for("admin_login"))

        oid = to_object_id(customer_id)
        if not oid:
            abort(404)
        customers_col.delete_one({"_id": oid})
        return redirect(url_for("admin_customers"))

    # ---------------- EDIT CUSTOMER ----------------
    @app.route("/admin/customer/edit/<customer_id>", methods=["POST"])
    def edit_customer(customer_id):
        if not session.get("admin_logged_in"):
            return redirect(url_for("admin_login"))

        oid = to_object_id(customer_id)
        if not oid:
            abort(404)

        name = request.form.get("name")
        phone = normalize_phone(request.form.get("phone"))
        address = request.form.get("address")

        customers_col.update_one(
            {"_id": oid},
            {"$set": {
                "name": name,
                "phone": phone,
                "address": address
            }}
        )
        return redirect(url_for("admin_customers"))

    # ---------------- ADMIN ORDERS PAGE ----------------
    @app.route("/admin/orders")
    def admin_orders():
        if not session.get("admin_logged_in"):
            return redirect(url_for("admin_login"))

        orders = [
            order_doc(o)
            for o in orders_col.find({}).sort("created_at", -1)
        ]
        orders_data = [
            {
                "id": o["id"],
                "customer_name": o.get("customer_name", ""),
                "phone": o.get("phone", ""),
                "address": o.get("address", ""),
                "order_details": o.get("order_details", ""),
                "total_amount": o.get("total_amount"),
                "order_source": o.get("order_source", ""),
                "payment_status": o.get("payment_status", "pending"),
                "order_status": o.get("order_status", "new"),
                "categories": o.get("categories", "") or ""
            }
            for o in orders
        ]
        categories = set()
        for order in orders:
            if order.get("categories"):
                for c in order["categories"].split(","):
                    c = c.strip()
                    if c:
                        categories.add(c)
        categories = sorted(categories)
        return render_template(
            "admin_orders.html",
            orders=orders,
            categories=categories,
            orders_data=orders_data,
            error=request.args.get("error"),
            success=request.args.get("success")
        )

    # ---------------- ADMIN ORDERS DATA (AJAX REFRESH) ----------------
    @app.route("/admin/orders/data")
    def admin_orders_data():
        if not session.get("admin_logged_in"):
            return jsonify({"success": False, "error": "Unauthorized"}), 401

        orders = orders_col.find({}).sort("created_at", -1)
        return jsonify([
            {
                "id": str(o["_id"]),
                "customer_name": o.get("customer_name", ""),
                "phone": o.get("phone", ""),
                "address": o.get("address", ""),
                "order_details": o.get("order_details", ""),
                "total_amount": o.get("total_amount"),
                "order_source": o.get("order_source", ""),
                "payment_status": o.get("payment_status", "pending"),
                "order_status": o.get("order_status", "new"),
                "categories": o.get("categories", "") or ""
            }
            for o in orders
        ])

    # ---------------- MANUAL ORDER FROM REGISTERED CUSTOMER ----------------
    @app.route("/admin/orders/manual", methods=["POST"])
    def admin_orders_manual():
        if not session.get("admin_logged_in"):
            return redirect(url_for("admin_login"))

        phone = request.form.get("phone")
        phone = normalize_phone(phone)
        order_details = request.form.get("order_details")
        total_amount = request.form.get("total_amount")
        categories = request.form.get("categories")

        if not phone or not order_details:
            return redirect(url_for("admin_orders", error="Phone and order details are required."))

        customer = customers_col.find_one({"phone": phone})
        if not customer:
            return redirect(url_for("admin_orders", error="Customer not found for this phone number."))

        order = {
            "customer_name": customer.get("name"),
            "phone": customer.get("phone"),
            "address": customer.get("address"),
            "order_details": order_details,
            "categories": categories,
            "total_amount": float(total_amount) if total_amount else None,
            "order_source": "whatsapp",
            "payment_status": "pending",
            "order_status": "review_pending",
            "created_at": datetime.utcnow()
        }
        orders_col.insert_one(order)
        return redirect(url_for("admin_orders", success="Order created and marked as review pending."))

    # ---------------- WASENDER WEBHOOK (WHATSAPP INCOMING) ----------------
    @app.route("/webhook/wasender", methods=["POST"])
    def wasender_webhook():
        data = request.get_json(silent=True) or {}
        event = data.get("event")
        if event != "messages.received":
            return jsonify({"ok": True}), 200

        msg = data.get("data", {}).get("messages", {})
        text = msg.get("messageBody")
        if not text:
            return jsonify({"ok": True}), 200

        # Optional verification using API key / instance id / session id
        api_key = app.config.get("WASENDER_API_KEY")
        instance_id = app.config.get("WASENDER_INSTANCE_ID")
        session_id = data.get("sessionId", "")
        auth_header = request.headers.get("Authorization", "")
        x_api_key = request.headers.get("X-API-KEY") or request.headers.get("x-api-key")

        if api_key:
            token = auth_header.replace("Bearer", "").strip() if auth_header else ""
            matches = token == api_key or x_api_key == api_key or session_id == api_key
            if not matches and instance_id:
                matches = instance_id in session_id
            if not matches:
                return jsonify({"ok": False, "error": "Unauthorized"}), 401

        sender_raw = msg.get("key", {}).get("cleanedSenderPn") or msg.get("key", {}).get("senderPn") or msg.get("remoteJid")
        sender_phone = normalize_phone(sender_raw)
        if not sender_phone:
            return jsonify({"ok": True}), 200

        customer = customers_col.find_one({"phone": sender_phone})
        if not customer:
            # If not registered, ignore but respond 200 to avoid retries
            return jsonify({"ok": True, "unregistered": True}), 200

        order = {
            "customer_name": customer.get("name"),
            "phone": customer.get("phone"),
            "address": customer.get("address"),
            "order_details": text,
            "categories": None,
            "total_amount": None,
            "order_source": "whatsapp",
            "payment_status": "pending",
            "order_status": "review_pending",
            "created_at": datetime.utcnow()
        }
        orders_col.insert_one(order)
        return jsonify({"ok": True}), 200

    # ---------------- ADD PRODUCT ----------------
    @app.route("/admin/product/add", methods=["POST"])
    def add_product():
        if not session.get("admin_logged_in"):
            return redirect(url_for("admin_login"))

        product = {
            "name": request.form.get("name"),
            "price": float(request.form.get("price") or 0),
            "description": request.form.get("description"),
            "image_url": request.form.get("image_url"),
            "unit": request.form.get("unit") or "per piece",
            "category": request.form.get("category") or "General",
            "is_active": True,
            "created_at": datetime.utcnow()
        }
        products_col.insert_one(product)

        return redirect(url_for("admin_dashboard"))

    # ---------------- TOGGLE PRODUCT VISIBILITY ----------------
    @app.route("/admin/product/toggle/<product_id>")
    def toggle_product(product_id):
        if not session.get("admin_logged_in"):
            return redirect(url_for("admin_login"))

        oid = to_object_id(product_id)
        if not oid:
            abort(404)
        product = products_col.find_one({"_id": oid})
        if not product:
            abort(404)
        products_col.update_one({"_id": oid}, {"$set": {"is_active": not product.get("is_active", True)}})

        return redirect(url_for("admin_dashboard"))

    # ---------------- EDIT PRODUCT ----------------
    @app.route("/admin/product/edit/<product_id>", methods=["POST"])
    def edit_product(product_id):
        if not session.get("admin_logged_in"):
            return redirect(url_for("admin_login"))

        oid = to_object_id(product_id)
        if not oid:
            abort(404)
        update_doc = {
            "name": request.form.get("name"),
            "price": float(request.form.get("price") or 0),
            "description": request.form.get("description"),
            "image_url": request.form.get("image_url"),
            "unit": request.form.get("unit") or "per piece",
            "category": request.form.get("category") or "General"
        }
        products_col.update_one({"_id": oid}, {"$set": update_doc})

        return redirect(url_for("admin_dashboard"))

    # ---------------- DELETE PRODUCT ----------------
    @app.route("/admin/product/delete/<product_id>")
    def delete_product(product_id):
        if not session.get("admin_logged_in"):
            return redirect(url_for("admin_login"))

        oid = to_object_id(product_id)
        if not oid:
            abort(404)
        products_col.delete_one({"_id": oid})

        return redirect(url_for("admin_dashboard"))

    # ---------------- UPDATE ORDER ----------------
    @app.route("/admin/update/<order_id>", methods=["POST"])
    def update_order(order_id):
        if not session.get("admin_logged_in"):
            return redirect(url_for("admin_login"))

        oid = to_object_id(order_id)
        if not oid:
            abort(404)
        orders_col.update_one(
            {"_id": oid},
            {"$set": {
                "payment_status": request.form.get("payment_status"),
                "order_status": request.form.get("order_status")
            }}
        )
        return redirect(url_for("admin_orders"))

    # ---------------- DELETE ORDER ----------------
    @app.route("/admin/order/delete/<order_id>")
    def delete_order(order_id):
        if not session.get("admin_logged_in"):
            return redirect(url_for("admin_login"))

        oid = to_object_id(order_id)
        if not oid:
            abort(404)
        orders_col.delete_one({"_id": oid})

        return redirect(url_for("admin_orders"))

    # ---------------- LOGOUT ----------------
    @app.route("/admin/logout")
    def admin_logout():
        session.clear()
        return redirect(url_for("admin_login"))

    # ---------------- CREATE ORDER API (MANUAL / WHATSAPP) ----------------
    @app.route("/api/order/create", methods=["POST"])
    def create_order():
        data = request.get_json()

        required = ["customer_name", "phone", "address", "order_details"]
        for field in required:
            if not data.get(field):
                return jsonify({"success": False, "error": f"{field} is required"}), 400

        order = {
            "customer_name": data["customer_name"],
            "phone": normalize_phone(data["phone"]),
            "address": data["address"],
            "order_details": data["order_details"],
            "categories": data.get("categories"),
            "total_amount": data.get("total_amount"),
            "order_source": data.get("order_source") or "whatsapp",
            "payment_status": "pending",
            "order_status": "new",
            "created_at": datetime.utcnow()
        }

        result = orders_col.insert_one(order)

        return jsonify({
            "success": True,
            "order_id": str(result.inserted_id)
        }), 201

    # ---------------- CUSTOMER PRODUCT API ----------------
    @app.route("/api/products")
    def get_products():
        products = products_col.find({"is_active": True})

        return jsonify([
            {
                "id": str(p["_id"]),
                "name": p.get("name"),
                "price": p.get("price"),
                "description": p.get("description"),
                "image_url": p.get("image_url"),
                "unit": p.get("unit") or "per piece",
                "category": p.get("category") or "General"
            } for p in products
        ])

    # ---------------- CUSTOMER STORE PAGE ----------------
    @app.route("/store")
    def store():
        products = [
            product_doc(p)
            for p in products_col.find({"is_active": True})
        ]
        return render_template("store.html", products=products)

    # ---------------- PRODUCT DETAIL PAGE ----------------
    @app.route("/product/<product_id>")
    def product_detail(product_id):
        oid = to_object_id(product_id)
        if not oid:
            abort(404)
        product = products_col.find_one({"_id": oid, "is_active": True})
        if not product:
            abort(404)
        category = product.get("category") or "General"
        related_cursor = products_col.find(
            {
                "_id": {"$ne": oid},
                "is_active": True,
                "category": category
            }
        ).sort("created_at", -1).limit(6)
        related = [product_doc(p) for p in related_cursor]

        if len(related) < 6:
            exclude_ids = [oid] + [to_object_id(r["id"]) for r in related if r.get("id")]
            extra_cursor = products_col.find(
                {"_id": {"$nin": exclude_ids}, "is_active": True}
            ).sort("created_at", -1).limit(6 - len(related))
            related.extend([product_doc(p) for p in extra_cursor])

        return render_template("product_detail.html", product=product_doc(product), related=related)

    return app


if __name__ == "__main__":
    app = create_app()
    app.run(debug=True)
