const get = (id) => document.getElementById(id);
const labels = { lead: "Lead", applied: "Applied", in_progress: "In progress", delivered: "Delivered", paid: "Paid" };
const authForm = get("auth-form");
const jobForm = get("job-form");
const jobDialog = get("job-dialog");
const deleteDialog = get("delete-dialog");
let registering = false;
let jobs = [];
let editing = null;

async function api(path, method = "GET", data) {
  const response = await fetch("/api/" + path, {
    method,
    headers: data ? { "Content-Type": "application/json" } : undefined,
    body: data ? JSON.stringify(data) : undefined
  });
  if (response.status === 204) return;
  const result = await response.json();
  if (!response.ok) throw Object.assign(new Error(result.error), { status: response.status });
  return result;
}

function message(element, text = "") {
  element.textContent = text;
  element.hidden = !text;
}

function make(tag, text, className) {
  const node = document.createElement(tag);
  node.textContent = text;
  if (className) node.className = className;
  return node;
}

function button(text, action) {
  const node = make("button", text);
  node.type = "button";
  node.addEventListener("click", action);
  return node;
}

function renderJobs() {
  const stage = get("stage-filter").value;
  const visible = jobs.filter((job) => !stage || stage === job.stage);
  get("job-count").textContent = `${visible.length} of ${jobs.length} jobs`;
  get("jobs").replaceChildren(...visible.map((job) => {
    const card = make("article", "", "job");
    card.append(make("span", labels[job.stage], "pill"), make("h2", job.title));
    if (job.client) card.append(make("p", job.client));
    if (job.due) card.append(make("p", `Due ${job.due}`));
    if (job.notes) card.append(make("p", job.notes));
    const actions = make("div", "", "row");
    actions.append(button("Edit", () => openJob(job)));
    if (job.url) {
      const link = make("a", "Open listing");
      link.href = job.url;
      link.target = "_blank";
      link.rel = "noopener noreferrer";
      actions.append(link);
    }
    card.append(actions);
    return card;
  }));
  if (!visible.length) get("jobs").append(make("p", stage ? "No jobs in this stage yet." : "Add your first job to get started."));
}

async function showWorkspace(session) {
  jobs = await api("jobs");
  get("account").textContent = session.username;
  get("gate").hidden = true;
  get("workspace").hidden = false;
  get("stage-filter").value = "";
  renderJobs();
}

function openJob(job = null) {
  jobForm.reset();
  editing = job;
  get("job-form-title").textContent = job ? "Edit job" : "New job";
  get("delete-job").hidden = !job;
  message(get("job-error"));
  if (job) for (const name of ["title", "client", "stage", "due", "url", "notes"]) jobForm.elements[name].value = job[name];
  jobDialog.showModal();
}

async function submit(event, action, target) {
  event.preventDefault();
  const form = event.currentTarget;
  const data = Object.fromEntries(new FormData(form));
  for (const control of form.elements) control.disabled = true;
  message(target);
  try {
    await action(data);
  } catch (error) {
    message(target, error.message);
  } finally {
    for (const control of form.elements) control.disabled = false;
  }
}

get("auth-switch").addEventListener("click", () => {
  registering = !registering;
  const label = registering ? "Create an account" : "Sign in";
  get("auth-title").textContent = label;
  get("auth-submit").textContent = label;
  get("auth-switch").textContent = registering ? "Back to sign in" : "Create an account";
  get("password").autocomplete = registering ? "new-password" : "current-password";
  message(get("notice"));
});
authForm.addEventListener("submit", (event) => submit(event, async (data) => {
  const session = await api(registering ? "register" : "login", "POST", data);
  authForm.reset();
  await showWorkspace(session);
}, get("notice")));

get("logout").addEventListener("click", async (event) => {
  const control = event.currentTarget;
  control.disabled = true;
  try {
    await api("logout", "POST");
    get("workspace").hidden = true;
    get("gate").hidden = false;
    jobs = [];
    get("jobs").replaceChildren();
    if (registering) get("auth-switch").click();
    get("notice").hidden = true;
    authForm.elements.username.focus();
  } catch (error) {
    message(get("notice"), error.message);
  } finally {
    control.disabled = false;
  }
});
get("stage-filter").addEventListener("change", renderJobs);
get("new-job").addEventListener("click", () => openJob());
get("close-job").addEventListener("click", () => jobDialog.close());
jobForm.addEventListener("submit", (event) => submit(event, async (data) => {
  const job = editing ? await api(`jobs/${editing.id}`, "PUT", data) : await api("jobs", "POST", data);
  jobs = editing ? jobs.map((item) => item.id === job.id ? job : item) : [job, ...jobs];
  if (get("stage-filter").value && get("stage-filter").value !== job.stage) get("stage-filter").value = "";
  jobDialog.close();
  renderJobs();
}, get("job-error")));
get("delete-job").addEventListener("click", () => {
  get("delete-label").textContent = editing.title;
  message(get("delete-error"));
  deleteDialog.showModal();
});
get("cancel-delete").addEventListener("click", () => deleteDialog.close());
get("delete-form").addEventListener("submit", (event) => submit(event, async () => {
  await api(`jobs/${editing.id}`, "DELETE");
  jobs = jobs.filter(({ id }) => id !== editing.id);
  deleteDialog.close();
  jobDialog.close();
  renderJobs();
}, get("delete-error")));

api("session").then(showWorkspace).catch((error) => {
  if (error.status !== 401) message(get("notice"), error.message);
});
