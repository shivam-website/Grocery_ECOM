async function submitOrder() {
    const name = document.getElementById("name").value.trim();
    const phone = document.getElementById("phone").value.trim();
    const address = document.getElementById("address").value.trim();
    const details = document.getElementById("details").value.trim();
    const msg = document.getElementById("msg");

    if (!name || !phone || !address || !details) {
        msg.innerHTML = "<div class='error'>All fields are required</div>";
        return;
    }

    const res = await fetch("/api/order/create", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
            customer_name: name,
            phone: phone,
            address: address,
            order_details: details,
            order_source: "website"
        })
    });

    const data = await res.json();

    if (data.success) {
        msg.innerHTML = `<div class='success'>
            Order placed successfully!<br>
            Order ID: ${data.order_id}<br>
            We will contact you shortly.
        </div>`;
    } else {
        msg.innerHTML = `<div class='error'>${data.error}</div>`;
    }
}
