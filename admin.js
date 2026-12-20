const main = document.querySelector("#admin-main");
const message = document.querySelector("#admin-message");
const subscriberRows = document.querySelector("#subscriber-rows");
let subscriberOffset = 0;

function cell(row, value) {
  const element = document.createElement("td");
  element.textContent = value ?? "—";
  row.append(element);
  return element;
}

function date(value) {
  return value ? new Date(value).toLocaleDateString() : "—";
}

async function api(path, options) {
  const response = await fetch(path, options);
  const result = await response.json();
  if (!response.ok) throw new Error(result.error || "Request failed.");
  return result;
}

async function loadDashboard() {
  const { stats, payments, actions, billingConfigured } = await api("/api/admin/dashboard");
  const metrics = document.querySelector("#admin-metrics");
  metrics.replaceChildren();
  for (const [label, value] of [["Subscribers", stats.users.total], ["Free", stats.users.free || 0], ["Paid", stats.users.paid || 0], ["Active subscriptions", stats.users.active || 0], ["Past due", stats.users.past_due || 0]]) {
    const item = document.createElement("div");
    const number = document.createElement("strong");
    number.textContent = value;
    const title = document.createElement("span");
    title.textContent = label;
    item.append(number, title);
    metrics.append(item);
  }
  stats.revenue.forEach((revenue) => {
    const item = document.createElement("div");
    const number = document.createElement("strong");
    number.textContent = new Intl.NumberFormat(undefined, { style: "currency", currency: revenue.currency.toUpperCase() }).format(revenue.total / 100);
    const title = document.createElement("span");
    title.textContent = `Collected · ${revenue.invoices} invoices`;
    item.append(number, title);
    metrics.append(item);
  });
  document.querySelector("#billing-status").textContent = billingConfigured ? "Stripe billing configured" : "Stripe billing needs configuration";
  const paymentRows = document.querySelector("#payment-rows");
  paymentRows.replaceChildren();
  payments.forEach((payment) => {
    const row = document.createElement("tr");
    cell(row, payment.email);
    cell(row, new Intl.NumberFormat(undefined, { style: "currency", currency: payment.currency.toUpperCase() }).format(payment.amount / 100));
    cell(row, payment.status);
    cell(row, date(payment.paid_at));
    const linkCell = cell(row, "");
    if (payment.receipt_url) {
      const link = document.createElement("a");
      link.href = payment.receipt_url;
      link.target = "_blank";
      link.rel = "noopener noreferrer";
      link.textContent = "View invoice";
      linkCell.append(link);
    }
    paymentRows.append(row);
  });
  const activityRows = document.querySelector("#activity-rows");
  activityRows.replaceChildren();
  actions.forEach((action) => {
    const row = document.createElement("tr");
    cell(row, action.actor_email);
    cell(row, action.target_email);
    cell(row, `${action.action}: ${action.detail}`);
    cell(row, date(action.created_at));
    activityRows.append(row);
  });
}

async function loadSubscribers(reset = false) {
  if (reset) {
    subscriberOffset = 0;
    subscriberRows.replaceChildren();
  }
  const query = encodeURIComponent(document.querySelector("#subscriber-search").value);
  const { subscribers } = await api(`/api/admin/subscribers?q=${query}&offset=${subscriberOffset}`);
  subscribers.forEach((subscriber) => {
    const row = document.createElement("tr");
    cell(row, subscriber.email);
    cell(row, subscriber.tier + (subscriber.role === "superadmin" ? " · admin" : ""));
    cell(row, subscriber.subscription_status);
    cell(row, date(subscriber.created_at));
    const action = cell(row, "");
    if (subscriber.role !== "superadmin") {
      const select = document.createElement("select");
      for (const [value, label] of [["auto", "Stripe managed"], ["free", "Free"], ["paid", "Paid"]]) {
        const option = document.createElement("option");
        option.value = value;
        option.textContent = label;
        select.append(option);
      }
      select.value = subscriber.manual_tier || "auto";
      select.setAttribute("aria-label", `Access for ${subscriber.email}`);
      select.addEventListener("change", async () => {
        try {
          await api(`/api/admin/subscribers/${subscriber.id}/tier`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ tier: select.value }) });
          message.textContent = `Updated ${subscriber.email}.`;
          await Promise.all([loadSubscribers(true), loadDashboard()]);
        } catch (error) { message.textContent = error.message; }
      });
      action.append(select);
    }
    const statusCell = cell(row, "");
    if (subscriber.role === "superadmin") {
      statusCell.textContent = "Active";
    } else {
      const statusSelect = document.createElement("select");
      for (const [value, label] of [["active", "Active"], ["suspended", "Suspended"]]) {
        const option = document.createElement("option");
        option.value = value;
        option.textContent = label;
        statusSelect.append(option);
      }
      statusSelect.value = subscriber.account_status;
      statusSelect.setAttribute("aria-label", `Account status for ${subscriber.email}`);
      statusSelect.addEventListener("change", async () => {
        try {
          await api(`/api/admin/subscribers/${subscriber.id}/status`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ status: statusSelect.value }) });
          message.textContent = `Updated ${subscriber.email}.`;
          await Promise.all([loadSubscribers(true), loadDashboard()]);
        } catch (error) { message.textContent = error.message; }
      });
      statusCell.append(statusSelect);
    }
    subscriberRows.append(row);
  });
  subscriberOffset += subscribers.length;
  document.querySelector("#load-more").hidden = subscribers.length < 100;
}

document.querySelector("#subscriber-search").addEventListener("input", () => loadSubscribers(true).catch((error) => { message.textContent = error.message; }));
document.querySelector("#load-more").addEventListener("click", () => loadSubscribers().catch((error) => { message.textContent = error.message; }));

Promise.all([loadDashboard(), loadSubscribers(true)]).then(() => { main.hidden = false; }).catch((error) => {
  document.querySelector("#admin-error").textContent = error.message;
});
