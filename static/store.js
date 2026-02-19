const cart = new Map();
let productsCache = [];
let activeCategory = "all";
let searchQuery = "";
let sortMode = "newest";
let pageSize = 24;
let visibleCount = 24;
const MIN_ORDER = 1000;

function showToast(message) {
    const toast = document.getElementById("toast");
    if (!toast) return;
    toast.textContent = message;
    toast.classList.add("show");
    clearTimeout(showToast._t);
    showToast._t = setTimeout(() => toast.classList.remove("show"), 1400);
}

function loadCartFromStorage() {
    const raw = localStorage.getItem("freshcart_cart");
    cart.clear();
    if (!raw) {
        renderCart();
        return;
    }
    try {
        const data = JSON.parse(raw);
        Object.values(data).forEach(item => {
            const normalized = {
                id: String(item.id),
                name: item.name,
                unit: item.unit || "per piece",
                price: Number(item.price) || 0,
                qty: Number(item.qty) || 0,
                category: item.category || "General"
            };
            if (normalized.qty > 0) {
                cart.set(normalized.id, normalized);
            }
        });
        renderCart();
    } catch (err) {
        console.warn("Failed to load cart from storage");
        renderCart();
    }
}

function saveCartToStorage() {
    const obj = {};
    cart.forEach((value, key) => {
        obj[key] = value;
    });
    localStorage.setItem("freshcart_cart", JSON.stringify(obj));
}

async function loadProducts() {
    const res = await fetch("/api/products");
    const products = await res.json();
    productsCache = products;

    renderCategoryFilter(products);
    applyFilters();
}

function renderCategoryFilter(products) {
    const select = document.getElementById("categoryFilter");
    if (!select) return;
    const categories = new Set(["all"]);
    products.forEach(p => categories.add((p.category || "General").trim()));
    const options = Array.from(categories);
    select.innerHTML = options.map(c => `<option value="${c.toLowerCase()}">${c === "all" ? "All categories" : c}</option>`).join("");
    select.value = activeCategory;
    renderCategoryPills(options);
}

function renderCategoryPills(options) {
    const wrap = document.getElementById("categoryPills");
    if (!wrap) return;
    wrap.innerHTML = options.map(c => {
        const value = c.toLowerCase();
        const label = c === "all" ? "All" : c;
        const active = value === activeCategory ? "active" : "";
        return `<button class="category-pill ${active}" data-cat="${value}" type="button">${label}</button>`;
    }).join("");
}

function applyFilters(resetVisible = true) {
    if (resetVisible) {
        visibleCount = pageSize;
    }
    const filtered = productsCache.filter(p => {
        const category = (p.category || "General").trim().toLowerCase();
        const matchesCategory = activeCategory === "all" || category === activeCategory;
        const hay = `${p.name || ""} ${p.description || ""} ${category}`.toLowerCase();
        const matchesSearch = !searchQuery || hay.includes(searchQuery);
        return matchesCategory && matchesSearch;
    });

    const sorted = filtered.sort((a, b) => {
        if (sortMode === "price_low") return Number(a.price || 0) - Number(b.price || 0);
        if (sortMode === "price_high") return Number(b.price || 0) - Number(a.price || 0);
        if (sortMode === "name_az") return String(a.name || "").localeCompare(String(b.name || ""));
        return 0;
    });

    renderProducts(sorted.slice(0, visibleCount));
    updateResultsCount(filtered.length);
    updateLoadMore(filtered.length);
}

function renderProducts(products) {
    const div = document.getElementById("products");
    div.innerHTML = "";
    products.forEach(p => {
        const category = (p.category || "General").trim();
        const el = document.createElement("div");
        el.className = "product";
        el.dataset.category = category.toLowerCase();
        const unit = p.unit || "per piece";
        const step = unit === "per kg" ? "0.25" : "1";
        const min = step;
        el.innerHTML = `
            ${p.image_url ? `<img src="${p.image_url}" alt="${p.name}">` : ""}
            <a href="/product/${p.id}" class="title">${p.name}</a>
            <div class="tag-row">
                <span class="badge-small">Delivery today</span>
                <span class="badge-small">${category}</span>
            </div>
            <div class="meta">Rs ${p.price} / ${unit}</div>
            <div class="meta">${(p.description || "").slice(0, 90)}${p.description && p.description.length > 90 ? "..." : ""}</div>
            <a class="more" href="/product/${p.id}">View details →</a>
            <div class="product-actions">
                <input type="number" min="${min}" step="${step}" value="${min}" data-qty>
                <button data-add="${p.id}">Add</button>
            </div>
        `;
        div.appendChild(el);
    });
}

function updateResultsCount(count) {
    const el = document.getElementById("resultsCount");
    if (!el) return;
    el.textContent = `${count} items`;
    const empty = document.getElementById("emptyState");
    if (empty) {
        empty.style.display = count === 0 ? "" : "none";
    }
}

function updateLoadMore(total) {
    const btn = document.getElementById("loadMoreBtn");
    if (!btn) return;
    btn.style.display = total > visibleCount ? "" : "none";
}

function addToCart(product, qty) {
    const cleanQty = Number(qty);
    if (!Number.isFinite(cleanQty) || cleanQty <= 0) {
        alert("Please enter a valid quantity.");
        return;
    }
    const existing = cart.get(product.id);
    if (existing) {
        existing.qty += cleanQty;
    } else {
        cart.set(product.id, {
            id: product.id,
            name: product.name,
            unit: product.unit || "per piece",
            price: Number(product.price),
            qty: cleanQty,
            category: product.category || "General"
        });
    }
    saveCartToStorage();
    renderCart();
    showToast("Added to cart");
}

function renderCart() {
    const div = document.getElementById("cart");
    if (cart.size === 0) {
        div.innerHTML = `<strong>Your cart is empty.</strong><br>Add items to see them here before checkout.`;
        updateTotal();
        return;
    }

    let rows = "";
    cart.forEach(item => {
        const lineTotal = item.price * item.qty;
        const step = item.unit === "per kg" ? "0.25" : "1";
        const min = step;
        rows += `
            <div class="cart-row" data-id="${item.id}">
                <strong>${item.name}</strong><br>
                <span class="meta">${item.qty} ${item.unit} × Rs ${item.price} = Rs ${lineTotal.toFixed(2)}</span><br>
                <div class="product-actions" style="margin-top:8px;">
                    <input type="number" min="${min}" step="${step}" value="${item.qty}" data-qty-input>
                    <button class="btn-ghost" data-remove="${item.id}">Remove</button>
                </div>
            </div>
            <hr style="border:none;border-top:1px solid #eee3d9;margin:12px 0;">`;
    });
    div.innerHTML = rows;
    updateTotal();
    saveCartToStorage();
}

function updateTotal() {
    const totalEl = document.getElementById("cartTotal");
    if (!totalEl) return;
    let total = 0;
    let items = 0;
    cart.forEach(item => {
        total += item.price * item.qty;
        items += item.qty;
    });
    totalEl.textContent = `Rs ${total.toFixed(2)}`;
    const mobileText = document.getElementById("mobileCartText");
    if (mobileText) {
        mobileText.textContent = `${items} items • Rs ${total.toFixed(2)}`;
    }
    const checkoutBtn = document.getElementById("checkoutBtn");
    const minNote = document.getElementById("minOrderNote");
    if (checkoutBtn && minNote) {
        if (total < MIN_ORDER) {
            checkoutBtn.disabled = true;
            checkoutBtn.style.opacity = "0.6";
            minNote.textContent = `Minimum order is Rs ${MIN_ORDER}. Add Rs ${(MIN_ORDER - total).toFixed(2)} more.`;
            minNote.style.display = "";
        } else {
            checkoutBtn.disabled = false;
            checkoutBtn.style.opacity = "1";
            minNote.style.display = "none";
        }
    }
}

function checkout() {
    if (cart.size === 0) {
        alert("Cart is empty");
        return;
    }
    let total = 0;
    cart.forEach(item => {
        total += item.price * item.qty;
    });
    if (total < MIN_ORDER) {
        alert(`Minimum order is Rs ${MIN_ORDER}. Please add more items.`);
        return;
    }

    const name = document.getElementById("customerName")?.value.trim();
    const phone = document.getElementById("customerPhone")?.value.trim();
    const address = document.getElementById("customerAddress")?.value.trim();

    if (!name || !phone || !address) {
        alert("Please fill your name, phone number, and delivery address.");
        return;
    }

    let itemsText = "";
    total = 0;
    const categories = new Set();
    cart.forEach(item => {
        const lineTotal = item.price * item.qty;
        total += lineTotal;
        categories.add(item.category);
        itemsText += `- ${item.name}: ${item.qty} ${item.unit} × Rs ${item.price} = Rs ${lineTotal.toFixed(2)}\n`;
    });

    const orderPayload = {
        customer_name: name,
        phone: phone,
        address: address,
        order_details: itemsText.trim(),
        categories: Array.from(categories).filter(Boolean).join(", "),
        total_amount: Number(total.toFixed(2)),
        order_source: "website"
    };

    fetch("/api/order/create", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(orderPayload)
    })
        .then(res => res.json())
        .then(data => {
            const orderIdLine = data?.order_id ? `\nOrder ID: ${data.order_id}` : "";
            const msg = encodeURIComponent(
                `Hello, I want to place an order.${orderIdLine}\nName: ${name}\nPhone: ${phone}\nAddress: ${address}\n\nItems:\n${itemsText}\nTotal: Rs ${total.toFixed(2)}`
            );
            cart.clear();
            saveCartToStorage();
            renderCart();
            window.location.href = `https://wa.me/9779819809195?text=${msg}`;
        })
        .catch(() => {
            const msg = encodeURIComponent(
                `Hello, I want to place an order.\nName: ${name}\nPhone: ${phone}\nAddress: ${address}\n\nItems:\n${itemsText}\nTotal: Rs ${total.toFixed(2)}`
            );
            window.location.href = `https://wa.me/9779819809195?text=${msg}`;
        });
}

document.getElementById("products")?.addEventListener("click", (e) => {
    const button = e.target.closest("[data-add]");
    if (!button) return;
    const id = String(button.dataset.add);
    const card = button.closest(".product");
    const qtyInput = card?.querySelector("[data-qty]");
    const qty = qtyInput?.value || 1;
    const product = productsCache.find(p => String(p.id) === id);
    if (product) {
        addToCart({
            id: String(product.id),
            name: product.name,
            unit: product.unit || "per piece",
            price: Number(product.price),
            category: (product.category || "General").trim()
        }, qty);
    }
});

const cartDiv = document.getElementById("cart");
cartDiv?.addEventListener("click", (e) => {
    const removeBtn = e.target.closest("[data-remove]");
    if (!removeBtn) return;
    const id = String(removeBtn.dataset.remove);
    cart.delete(id);
    saveCartToStorage();
    renderCart();
});

cartDiv?.addEventListener("input", (e) => {
    if (!e.target.matches("[data-qty-input]")) return;
    const row = e.target.closest("[data-id]");
    const id = String(row.dataset.id);
    const item = cart.get(id);
    if (!item) return;
    const qty = Number(e.target.value);
    if (!Number.isFinite(qty) || qty <= 0) return;
    item.qty = qty;
    saveCartToStorage();
    renderCart();
});

document.getElementById("categoryFilter")?.addEventListener("change", (e) => {
    activeCategory = e.target.value;
    applyFilters();
});

document.getElementById("categoryPills")?.addEventListener("click", (e) => {
    const btn = e.target.closest("[data-cat]");
    if (!btn) return;
    activeCategory = btn.dataset.cat;
    const select = document.getElementById("categoryFilter");
    if (select) select.value = activeCategory;
    renderCategoryPills(Array.from(new Set(productsCache.map(p => (p.category || "General").trim()).concat(["all"]))));
    applyFilters();
});

document.getElementById("productSearch")?.addEventListener("input", (e) => {
    searchQuery = e.target.value.trim().toLowerCase();
    applyFilters();
});

document.getElementById("sortFilter")?.addEventListener("change", (e) => {
    sortMode = e.target.value;
    applyFilters(false);
});

document.getElementById("loadMoreBtn")?.addEventListener("click", () => {
    visibleCount += pageSize;
    applyFilters(false);
});

document.getElementById("clearFilters")?.addEventListener("click", () => {
    searchQuery = "";
    activeCategory = "all";
    sortMode = "newest";
    const search = document.getElementById("productSearch");
    const select = document.getElementById("categoryFilter");
    const sort = document.getElementById("sortFilter");
    if (search) search.value = "";
    if (select) select.value = "all";
    if (sort) sort.value = "newest";
    renderCategoryPills(Array.from(new Set(productsCache.map(p => (p.category || "General").trim()).concat(["all"]))));
    applyFilters();
});

window.addEventListener("DOMContentLoaded", () => {
    loadCartFromStorage();
    loadProducts();
});
