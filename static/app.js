let csrf = "";
const $ = (s) => document.querySelector(s);

async function api(path, method = "GET", body) {
  const res = await fetch(path, {
    method,
    headers: { "Content-Type": "application/json", "X-CSRF-Token": csrf },
    body: body && JSON.stringify(body),
  });
  const data = res.status === 204 ? {} : await res.json().catch(() => ({}));
  $("#message").textContent = res.ok ? "" : data.error || "Request failed";
  if (!res.ok) throw new Error(data.error);
  return data;
}

function button(label, onClick) {
  const b = document.createElement("button");
  b.textContent = label;
  b.onclick = onClick;
  return b;
}

async function loadTasks() {
  const { tasks } = await api("/api/tasks");
  $("#tasks").replaceChildren(...tasks.map((t) => {
    const li = document.createElement("li");
    li.className = t.status;
    const title = document.createElement("strong");
    title.textContent = t.title;
    const text = document.createElement("p");
    text.textContent = t.description;
    li.append(title, text,
      button(t.status === "completed" ? "Reopen" : "Complete", async () => {
        await api(`/api/tasks/${t.id}`, "PATCH", { status: t.status === "completed" ? "pending" : "completed" });
        loadTasks();
      }), " ",
      button("Delete", async () => {
        await api(`/api/tasks/${t.id}`, "DELETE");
        loadTasks();
      }));
    return li;
  }));
}

async function refresh() {
  const s = await api("/api/session");
  csrf = s.csrf_token;
  $("#auth").hidden = !!s.user;
  $("#app").hidden = !s.user;
  $("#who").textContent = s.user || "";
  if (s.user) await loadTasks();
}

$("#auth").onsubmit = async (e) => {
  e.preventDefault();
  await api(`/api/${e.submitter.value}`, "POST", Object.fromEntries(new FormData(e.target)));
  e.target.reset();
  refresh();
};
$("#new").onsubmit = async (e) => {
  e.preventDefault();
  await api("/api/tasks", "POST", Object.fromEntries(new FormData(e.target)));
  e.target.reset();
  loadTasks();
};
$("#logout").onclick = async () => {
  await api("/api/logout", "POST");
  refresh();
};
refresh();
