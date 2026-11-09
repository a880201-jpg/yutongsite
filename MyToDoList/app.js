import { initializeApp } from "https://www.gstatic.com/firebasejs/11.0.2/firebase-app.js";
import {
  getAuth,
  GoogleAuthProvider,
  signInWithPopup,
  signOut,
  onAuthStateChanged
} from "https://www.gstatic.com/firebasejs/11.0.2/firebase-auth.js";
import {
  getFirestore,
  collection,
  doc,
  setDoc,
  addDoc,
  updateDoc,
  deleteDoc,
  query,
  where,
  onSnapshot,
  serverTimestamp,
  arrayUnion
} from "https://www.gstatic.com/firebasejs/11.0.2/firebase-firestore.js";
import { firebaseConfig } from "./firebase-config.js";

// Initialize Firebase App, Auth, and Firestore
const app = initializeApp(firebaseConfig);
const auth = getAuth(app);
const db = getFirestore(app);
const googleProvider = new GoogleAuthProvider();

// Built-in default collaborative list
const DEFAULT_LIST = {
  id: "default-shared",
  name: "團隊共同待辦清單",
  icon: "🌐",
  description: "所有登入的協作成員皆可在此即時新增、指派與勾選待辦事項",
  isPublic: true,
  ownerUid: "system",
  ownerName: "系統預設",
  memberUids: [],
  memberEmails: []
};

// Application State
let currentUser = null;
let currentListId = new URLSearchParams(window.location.search).get("list") || DEFAULT_LIST.id;
let listsMap = new Map([[DEFAULT_LIST.id, DEFAULT_LIST]]);
let collaborators = [];
let currentTodos = [];
let activeFilter = "all";
let searchQuery = "";
let sortBy = "newest";

// Unsubscribe handles
let unsubUsers = null;
let unsubPublicLists = null;
let unsubMemberLists = null;
let unsubEmailLists = null;
let unsubTodos = null;

// DOM Elements
const authView = document.getElementById("auth-view");
const appView = document.getElementById("app-view");
const googleLoginBtn = document.getElementById("google-login-btn");
const authErrorMsg = document.getElementById("auth-error-msg");
const logoutBtn = document.getElementById("logout-btn");

const currentUserAvatar = document.getElementById("current-user-avatar");
const currentUserName = document.getElementById("current-user-name");
const currentUserEmail = document.getElementById("current-user-email");

const listsNav = document.getElementById("lists-nav");
const collaboratorsListEl = document.getElementById("collaborators-list");
const collaboratorCountEl = document.getElementById("collaborator-count");

const currentBoardTitle = document.getElementById("current-board-title");
const currentBoardDesc = document.getElementById("current-board-desc");
const shareListBtn = document.getElementById("share-list-btn");
const inviteMemberBtn = document.getElementById("invite-member-btn");

const statTotal = document.getElementById("stat-total");
const statActive = document.getElementById("stat-active");
const statCompleted = document.getElementById("stat-completed");
const statPercent = document.getElementById("stat-percent");
const statProgressBar = document.getElementById("stat-progress-bar");

const addTodoForm = document.getElementById("add-todo-form");
const todoTitleInput = document.getElementById("todo-title-input");
const todoDescInput = document.getElementById("todo-desc-input");
const todoPriorityInput = document.getElementById("todo-priority-input");
const todoCategoryInput = document.getElementById("todo-category-input");
const todoAssigneeInput = document.getElementById("todo-assignee-input");
const todoDueInput = document.getElementById("todo-due-input");

const filterTabs = document.querySelectorAll(".filter-tab");
const searchInput = document.getElementById("search-input");
const sortSelect = document.getElementById("sort-select");
const todoListContainer = document.getElementById("todo-list-container");

const newListModal = document.getElementById("new-list-modal");
const openNewListModalBtn = document.getElementById("open-new-list-modal-btn");
const closeNewListModalBtn = document.getElementById("close-new-list-modal");
const cancelNewListBtn = document.getElementById("cancel-new-list-btn");
const newListForm = document.getElementById("new-list-form");

const inviteModal = document.getElementById("invite-modal");
const closeInviteModalBtn = document.getElementById("close-invite-modal");
const closeInviteFooterBtn = document.getElementById("close-invite-footer-btn");
const inviteListInfo = document.getElementById("invite-list-info");
const addCollaboratorEmailInput = document.getElementById("add-collaborator-email");
const addCollaboratorBtn = document.getElementById("add-collaborator-btn");
const currentListMembersEl = document.getElementById("current-list-members");

const toastEl = document.getElementById("toast");

// Helper: Show Toast
let toastTimer = null;
function showToast(message) {
  toastEl.textContent = message;
  toastEl.classList.remove("hidden");
  if (toastTimer) clearTimeout(toastTimer);
  toastTimer = setTimeout(() => {
    toastEl.classList.add("hidden");
  }, 3000);
}

// Helper: Safe avatar URL or fallback SVG data URI
function getAvatarSrc(name, photoURL) {
  if (photoURL && photoURL.startsWith("http")) return photoURL;
  const initial = (name || "U").trim().charAt(0).toUpperCase();
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="64" height="64"><rect width="100%" height="100%" fill="#eef2ff"/><text x="50%" y="54%" dominant-baseline="middle" text-anchor="middle" fill="#4f46e5" font-family="sans-serif" font-size="28" font-weight="bold">${initial}</text></svg>`;
  return `data:image/svg+xml;utf8,${encodeURIComponent(svg)}`;
}

// 1. Google Login & Logout
googleLoginBtn.addEventListener("click", async () => {
  authErrorMsg.textContent = "";
  try {
    await signInWithPopup(auth, googleProvider);
  } catch (err) {
    console.error("Google Sign-In Error:", err);
    if (err.code === "auth/unauthorized-domain") {
      authErrorMsg.textContent = "網域尚未授權：請確認已在 Firebase Console > Authentication > Settings > Authorized domains 加入 localhost。";
    } else if (err.code === "auth/operation-not-allowed") {
      authErrorMsg.textContent = "尚未啟用 Google 登入：請在 Firebase Console > Authentication > Sign-in method 啟用 Google 提供者。";
    } else {
      authErrorMsg.textContent = `登入失敗：${err.message}`;
    }
  }
});

logoutBtn.addEventListener("click", async () => {
  try {
    await signOut(auth);
    showToast("已安全登出");
  } catch (err) {
    console.error("Sign-Out Error:", err);
  }
});

// 2. Auth State Listener
onAuthStateChanged(auth, async (user) => {
  cleanupSubscriptions();

  if (!user) {
    currentUser = null;
    authView.classList.remove("hidden");
    appView.classList.add("hidden");
    return;
  }

  currentUser = user;
  const displayName = (user.displayName || (user.email ? user.email.split("@")[0] : "協作成員")).slice(0, 100);
  const email = (user.email || "member@youtong.app").slice(0, 200);
  const photoURL = (user.photoURL || "").slice(0, 500);

  currentUserName.textContent = displayName;
  currentUserEmail.textContent = email;
  currentUserAvatar.src = getAvatarSrc(displayName, photoURL);

  authView.classList.add("hidden");
  appView.classList.remove("hidden");

  // Sync user profile to Firestore (/users/{uid})
  try {
    await setDoc(
      doc(db, "users", user.uid),
      {
        uid: user.uid,
        displayName,
        email,
        photoURL,
        updatedAt: serverTimestamp()
      },
      { merge: true }
    );
  } catch (err) {
    console.warn("Could not update user profile:", err);
  }

  // Start real-time subscriptions
  subscribeToCollaborators();
  subscribeToLists();
  subscribeToTodos(currentListId);
});

function cleanupSubscriptions() {
  if (unsubUsers) { unsubUsers(); unsubUsers = null; }
  if (unsubPublicLists) { unsubPublicLists(); unsubPublicLists = null; }
  if (unsubMemberLists) { unsubMemberLists(); unsubMemberLists = null; }
  if (unsubEmailLists) { unsubEmailLists(); unsubEmailLists = null; }
  if (unsubTodos) { unsubTodos(); unsubTodos = null; }
}

// 3. Subscribe to Collaborators (/users)
function subscribeToCollaborators() {
  unsubUsers = onSnapshot(
    collection(db, "users"),
    (snapshot) => {
      collaborators = snapshot.docs.map((d) => d.data());
      renderCollaborators();
      populateAssigneeOptions();
    },
    (err) => {
      console.error("Users listener error:", err);
    }
  );
}

function renderCollaborators() {
  collaboratorCountEl.textContent = String(collaborators.length);
  collaboratorsListEl.innerHTML = "";
  collaborators.forEach((u) => {
    const row = document.createElement("div");
    row.className = "collaborator-item";

    const img = document.createElement("img");
    img.className = "avatar";
    img.src = getAvatarSrc(u.displayName, u.photoURL);
    img.alt = u.displayName || "成員";

    const info = document.createElement("div");
    info.className = "collaborator-info";

    const nameEl = document.createElement("div");
    nameEl.className = "collaborator-name";
    nameEl.textContent = u.uid === currentUser?.uid ? `${u.displayName} (你)` : u.displayName;

    const emailEl = document.createElement("div");
    emailEl.className = "collaborator-email";
    emailEl.textContent = u.email || "";

    info.appendChild(nameEl);
    info.appendChild(emailEl);
    row.appendChild(img);
    row.appendChild(info);
    collaboratorsListEl.appendChild(row);
  });
}

function populateAssigneeOptions() {
  const prevValue = todoAssigneeInput.value;
  todoAssigneeInput.innerHTML = '<option value="">👤 指派負責人（不限）</option>';
  collaborators.forEach((u) => {
    const opt = document.createElement("option");
    opt.value = JSON.stringify({ name: u.displayName || "", email: u.email || "" });
    opt.textContent = `👤 ${u.displayName} (${u.email})`;
    todoAssigneeInput.appendChild(opt);
  });
  if (prevValue) {
    todoAssigneeInput.value = prevValue;
  }
}

// 4. Subscribe to Collaborative Lists (/lists)
function subscribeToLists() {
  listsMap = new Map([[DEFAULT_LIST.id, DEFAULT_LIST]]);

  const mergeAndRenderLists = (snapshot) => {
    snapshot.docChanges().forEach((change) => {
      if (change.type === "removed") {
        listsMap.delete(change.doc.id);
      } else {
        listsMap.set(change.doc.id, { id: change.doc.id, ...change.doc.data() });
      }
    });
    if (!listsMap.has(currentListId)) {
      switchList(DEFAULT_LIST.id);
    } else {
      renderListsNav();
      updateBoardHeader();
    }
  };

  // Public lists
  const qPublic = query(collection(db, "lists"), where("isPublic", "==", true));
  unsubPublicLists = onSnapshot(qPublic, mergeAndRenderLists, (err) =>
    console.warn("Public lists listener error:", err)
  );

  // Lists where current user's UID is in memberUids
  const qMember = query(collection(db, "lists"), where("memberUids", "array-contains", currentUser.uid));
  unsubMemberLists = onSnapshot(qMember, mergeAndRenderLists, (err) =>
    console.warn("Member lists listener error:", err)
  );

  // Lists where current user's Email is in memberEmails
  if (currentUser.email) {
    const qEmail = query(
      collection(db, "lists"),
      where("memberEmails", "array-contains", currentUser.email.toLowerCase())
    );
    unsubEmailLists = onSnapshot(qEmail, mergeAndRenderLists, (err) =>
      console.warn("Email lists listener error:", err)
    );
  }

  renderListsNav();
  updateBoardHeader();
}

function renderListsNav() {
  listsNav.innerHTML = "";
  listsMap.forEach((list) => {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = `list-nav-item ${list.id === currentListId ? "active" : ""}`;

    const left = document.createElement("span");
    left.className = "list-nav-item-left";
    left.textContent = `${list.icon || "📋"} ${list.name}`;

    const badge = document.createElement("span");
    badge.className = "badge-pill";
    badge.textContent = list.isPublic ? "公開" : "專案";

    btn.appendChild(left);
    btn.appendChild(badge);
    btn.addEventListener("click", () => switchList(list.id));
    listsNav.appendChild(btn);
  });
}

function switchList(listId) {
  currentListId = listId;
  const url = new URL(window.location.href);
  if (listId === DEFAULT_LIST.id) {
    url.searchParams.delete("list");
  } else {
    url.searchParams.set("list", listId);
  }
  window.history.replaceState({}, "", url);

  renderListsNav();
  updateBoardHeader();
  subscribeToTodos(listId);
}

function updateBoardHeader() {
  const list = listsMap.get(currentListId) || DEFAULT_LIST;
  currentBoardTitle.textContent = `${list.icon || "📋"} ${list.name}`;
  currentBoardDesc.textContent =
    list.description ||
    (list.isPublic
      ? "公開協作清單：所有登入成員皆可即時查看、新增與勾選待辦事項"
      : `專案協作清單 · 建立者：${list.ownerName || "團隊成員"}`);
}

// 5. Subscribe to Todos in Current List (/todos)
function subscribeToTodos(listId) {
  if (unsubTodos) {
    unsubTodos();
    unsubTodos = null;
  }

  const q = query(collection(db, "todos"), where("listId", "==", listId));
  unsubTodos = onSnapshot(
    q,
    (snapshot) => {
      currentTodos = snapshot.docs.map((d) => ({
        id: d.id,
        ...d.data()
      }));
      updateStats();
      renderTodos();
    },
    (err) => {
      console.error("Todos listener error:", err);
      showToast("讀取待辦事項時發生錯誤");
    }
  );
}

function updateStats() {
  const total = currentTodos.length;
  const completed = currentTodos.filter((t) => t.completed).length;
  const active = total - completed;
  const percent = total > 0 ? Math.round((completed / total) * 100) : 0;

  statTotal.textContent = String(total);
  statActive.textContent = String(active);
  statCompleted.textContent = String(completed);
  statPercent.textContent = `${percent}%`;
  statProgressBar.style.width = `${percent}%`;
}

function renderTodos() {
  todoListContainer.innerHTML = "";

  const myEmail = (currentUser?.email || "").toLowerCase();
  const myUid = currentUser?.uid || "";

  let filtered = currentTodos.filter((t) => {
    if (activeFilter === "active" && t.completed) return false;
    if (activeFilter === "completed" && !t.completed) return false;
    if (activeFilter === "mine") {
      const assignedToMe = t.assigneeEmail && t.assigneeEmail.toLowerCase() === myEmail;
      const createdByMe = t.createdByUid === myUid;
      if (!assignedToMe && !createdByMe) return false;
    }

    if (searchQuery) {
      const hay = `${t.title || ""} ${t.description || ""} ${t.category || ""} ${t.assigneeName || ""} ${t.createdByName || ""}`.toLowerCase();
      if (!hay.includes(searchQuery)) return false;
    }
    return true;
  });

  const priorityRank = { high: 3, medium: 2, low: 1 };
  filtered.sort((a, b) => {
    // Keep incomplete items above completed items first
    if (a.completed !== b.completed) return a.completed ? 1 : -1;

    if (sortBy === "priority") {
      const diff = (priorityRank[b.priority] || 0) - (priorityRank[a.priority] || 0);
      if (diff !== 0) return diff;
    } else if (sortBy === "dueDate") {
      const da = a.dueDate || "9999-12-31";
      const dbDate = b.dueDate || "9999-12-31";
      if (da !== dbDate) return da.localeCompare(dbDate);
    }

    const ta = a.createdAt?.toMillis ? a.createdAt.toMillis() : 0;
    const tb = b.createdAt?.toMillis ? b.createdAt.toMillis() : 0;
    return tb - ta;
  });

  if (filtered.length === 0) {
    const empty = document.createElement("div");
    empty.className = "empty-state";
    empty.innerHTML = `
      <div style="font-size: 2rem; margin-bottom: 8px;">✨</div>
      <div style="font-weight: 700; color: var(--text-main); margin-bottom: 4px;">目前沒有符合條件的待辦事項</div>
      <div style="font-size: 0.88rem;">在上方輸入框新增第一筆團隊協作任務吧！</div>
    `;
    todoListContainer.appendChild(empty);
    return;
  }

  filtered.forEach((todo) => {
    const item = document.createElement("div");
    item.className = `todo-item ${todo.completed ? "completed" : ""}`;

    const left = document.createElement("div");
    left.className = "todo-item-left";

    const checkbox = document.createElement("input");
    checkbox.type = "checkbox";
    checkbox.className = "todo-checkbox";
    checkbox.checked = Boolean(todo.completed);
    checkbox.addEventListener("change", () => toggleTodoCompleted(todo));

    const body = document.createElement("div");
    body.className = "todo-body";

    const titleRow = document.createElement("div");
    titleRow.className = "todo-title-row";

    const titleSpan = document.createElement("span");
    titleSpan.className = "todo-title";
    titleSpan.textContent = todo.title;
    titleRow.appendChild(titleSpan);

    // Priority tag
    const pTag = document.createElement("span");
    const pMap = {
      high: { label: "高優先", cls: "priority-high" },
      medium: { label: "中優先", cls: "priority-medium" },
      low: { label: "低優先", cls: "priority-low" }
    };
    const pInfo = pMap[todo.priority] || pMap.medium;
    pTag.className = `tag ${pInfo.cls}`;
    pTag.textContent = pInfo.label;
    titleRow.appendChild(pTag);

    // Category tag
    if (todo.category) {
      const cTag = document.createElement("span");
      cTag.className = "tag category-tag";
      cTag.textContent = todo.category;
      titleRow.appendChild(cTag);
    }

    body.appendChild(titleRow);

    if (todo.description) {
      const descEl = document.createElement("div");
      descEl.className = "todo-desc";
      descEl.textContent = todo.description;
      body.appendChild(descEl);
    }

    const meta = document.createElement("div");
    meta.className = "todo-meta";

    if (todo.assigneeName) {
      const assigneeChip = document.createElement("span");
      assigneeChip.className = "assignee-chip";
      assigneeChip.textContent = `👉 負責人：${todo.assigneeName}`;
      meta.appendChild(assigneeChip);
    }

    if (todo.dueDate) {
      const dueSpan = document.createElement("span");
      dueSpan.textContent = `📅 截止：${todo.dueDate}`;
      meta.appendChild(dueSpan);
    }

    const creatorSpan = document.createElement("span");
    creatorSpan.textContent = `✍️ 建立：${todo.createdByName || "成員"}`;
    meta.appendChild(creatorSpan);

    if (todo.completed && todo.completedByName) {
      const doneSpan = document.createElement("span");
      doneSpan.style.color = "var(--success)";
      doneSpan.style.fontWeight = "600";
      doneSpan.textContent = `✓ 由 ${todo.completedByName} 完成`;
      meta.appendChild(doneSpan);
    }

    body.appendChild(meta);
    left.appendChild(checkbox);
    left.appendChild(body);

    const actions = document.createElement("div");
    actions.className = "todo-actions";

    const editBtn = document.createElement("button");
    editBtn.type = "button";
    editBtn.className = "action-btn";
    editBtn.title = "編輯標題或備註";
    editBtn.textContent = "編輯";
    editBtn.addEventListener("click", () => editTodoPrompt(todo));

    const delBtn = document.createElement("button");
    delBtn.type = "button";
    delBtn.className = "action-btn delete";
    delBtn.title = "刪除此待辦事項";
    delBtn.textContent = "刪除";
    delBtn.addEventListener("click", () => removeTodo(todo));

    actions.appendChild(editBtn);
    actions.appendChild(delBtn);

    item.appendChild(left);
    item.appendChild(actions);
    todoListContainer.appendChild(item);
  });
}

// 6. Add, Toggle, Edit, Delete Todo
addTodoForm.addEventListener("submit", async (e) => {
  e.preventDefault();
  if (!currentUser) return;

  const title = todoTitleInput.value.trim();
  if (!title) return;

  const description = todoDescInput.value.trim().slice(0, 2000);
  const priority = ["high", "medium", "low"].includes(todoPriorityInput.value)
    ? todoPriorityInput.value
    : "medium";
  const category = (todoCategoryInput.value || "工作").slice(0, 50);
  const dueDate = (todoDueInput.value || "").slice(0, 40);

  let assigneeName = "";
  let assigneeEmail = "";
  if (todoAssigneeInput.value) {
    try {
      const parsed = JSON.parse(todoAssigneeInput.value);
      assigneeName = (parsed.name || "").slice(0, 100);
      assigneeEmail = (parsed.email || "").slice(0, 200);
    } catch (_) {}
  }

  const createdByName = (
    currentUser.displayName ||
    (currentUser.email ? currentUser.email.split("@")[0] : "協作成員")
  ).slice(0, 100);

  try {
    await addDoc(collection(db, "todos"), {
      listId: currentListId,
      title: title.slice(0, 300),
      description,
      completed: false,
      priority,
      category,
      dueDate,
      assigneeName,
      assigneeEmail,
      createdByUid: currentUser.uid,
      createdByName,
      createdByEmail: (currentUser.email || "").slice(0, 200),
      createdByPhoto: (currentUser.photoURL || "").slice(0, 500),
      completedByName: "",
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp()
    });

    todoTitleInput.value = "";
    todoDescInput.value = "";
    todoDueInput.value = "";
    showToast("已新增待辦事項！");
  } catch (err) {
    console.error("Add todo error:", err);
    showToast(`新增失敗：${err.message}`);
  }
});

async function toggleTodoCompleted(todo) {
  if (!currentUser) return;
  const nextCompleted = !todo.completed;
  const myName = (
    currentUser.displayName ||
    (currentUser.email ? currentUser.email.split("@")[0] : "協作成員")
  ).slice(0, 100);

  try {
    await updateDoc(doc(db, "todos", todo.id), {
      completed: nextCompleted,
      completedByName: nextCompleted ? myName : "",
      updatedAt: serverTimestamp()
    });
  } catch (err) {
    console.error("Toggle todo error:", err);
    showToast("更新狀態失敗");
  }
}

async function editTodoPrompt(todo) {
  const newTitle = window.prompt("修改待辦事項標題：", todo.title);
  if (newTitle === null) return;
  const trimmedTitle = newTitle.trim();
  if (!trimmedTitle) {
    showToast("標題不可為空");
    return;
  }
  const newDesc = window.prompt("修改補充說明（可留空）：", todo.description || "");
  if (newDesc === null) return;

  try {
    await updateDoc(doc(db, "todos", todo.id), {
      title: trimmedTitle.slice(0, 300),
      description: newDesc.trim().slice(0, 2000),
      updatedAt: serverTimestamp()
    });
    showToast("已更新待辦事項");
  } catch (err) {
    console.error("Edit todo error:", err);
    showToast("更新失敗");
  }
}

async function removeTodo(todo) {
  if (!window.confirm(`確定要刪除「${todo.title}」嗎？`)) return;
  try {
    await deleteDoc(doc(db, "todos", todo.id));
    showToast("已刪除待辦事項");
  } catch (err) {
    console.error("Delete todo error:", err);
    showToast("刪除失敗：僅建立者或清單成員可刪除");
  }
}

// 7. Filters, Search & Sort
filterTabs.forEach((tab) => {
  tab.addEventListener("click", () => {
    filterTabs.forEach((t) => t.classList.remove("active"));
    tab.classList.add("active");
    activeFilter = tab.dataset.filter || "all";
    renderTodos();
  });
});

searchInput.addEventListener("input", () => {
  searchQuery = searchInput.value.trim().toLowerCase();
  renderTodos();
});

sortSelect.addEventListener("change", () => {
  sortBy = sortSelect.value;
  renderTodos();
});

// 8. Create Collaborative List Modal
openNewListModalBtn.addEventListener("click", () => {
  newListModal.classList.remove("hidden");
});
closeNewListModalBtn.addEventListener("click", () => {
  newListModal.classList.add("hidden");
});
cancelNewListBtn.addEventListener("click", () => {
  newListModal.classList.add("hidden");
});

newListForm.addEventListener("submit", async (e) => {
  e.preventDefault();
  if (!currentUser) return;

  const icon = document.getElementById("list-icon-input").value || "📋";
  const name = document.getElementById("list-name-input").value.trim().slice(0, 100);
  const description = document.getElementById("list-desc-input").value.trim().slice(0, 500);
  const isPublic = document.getElementById("list-public-input").value === "true";
  const rawEmails = document.getElementById("list-emails-input").value;

  if (!name) return;

  const memberEmails = rawEmails
    .split(",")
    .map((s) => s.trim().toLowerCase())
    .filter((s) => s.length > 0 && s.includes("@"))
    .slice(0, 90);

  if (currentUser.email && !memberEmails.includes(currentUser.email.toLowerCase())) {
    memberEmails.push(currentUser.email.toLowerCase());
  }

  const ownerName = (
    currentUser.displayName ||
    (currentUser.email ? currentUser.email.split("@")[0] : "協作成員")
  ).slice(0, 100);

  try {
    const docRef = await addDoc(collection(db, "lists"), {
      name,
      description,
      icon,
      ownerUid: currentUser.uid,
      ownerName,
      ownerEmail: (currentUser.email || "").slice(0, 200),
      memberUids: [currentUser.uid],
      memberEmails,
      isPublic,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp()
    });

    newListForm.reset();
    newListModal.classList.add("hidden");
    showToast(`已建立「${name}」協作清單！`);
    switchList(docRef.id);
  } catch (err) {
    console.error("Create list error:", err);
    showToast(`建立清單失敗：${err.message}`);
  }
});

// 9. Share Link & Manage Collaborators Modal
shareListBtn.addEventListener("click", async () => {
  const shareUrl = new URL(window.location.href);
  if (currentListId === DEFAULT_LIST.id) {
    shareUrl.searchParams.delete("list");
  } else {
    shareUrl.searchParams.set("list", currentListId);
  }
  try {
    await navigator.clipboard.writeText(shareUrl.toString());
    showToast("已複製協作清單連結！傳給夥伴即可一起編輯");
  } catch (_) {
    window.prompt("請複製以下協作連結分享給團隊夥伴：", shareUrl.toString());
  }
});

inviteMemberBtn.addEventListener("click", () => {
  renderInviteModalContent();
  inviteModal.classList.remove("hidden");
});
closeInviteModalBtn.addEventListener("click", () => inviteModal.classList.add("hidden"));
closeInviteFooterBtn.addEventListener("click", () => inviteModal.classList.add("hidden"));

function renderInviteModalContent() {
  const list = listsMap.get(currentListId) || DEFAULT_LIST;
  if (list.id === DEFAULT_LIST.id) {
    inviteListInfo.textContent = "「團隊共同待辦清單」為全體公開空間，任何使用 Google 登入的團隊夥伴皆可直接協作。";
    addCollaboratorEmailInput.disabled = true;
    addCollaboratorBtn.disabled = true;
    currentListMembersEl.textContent =
      collaborators.map((c) => `${c.displayName} (${c.email})`).join("、") || "所有已登入成員";
  } else {
    inviteListInfo.textContent = `清單「${list.name}」(${list.isPublic ? "團隊公開" : "指定成員協作"}) · 建立者：${list.ownerName}`;
    addCollaboratorEmailInput.disabled = false;
    addCollaboratorBtn.disabled = false;
    const emails = list.memberEmails && list.memberEmails.length > 0
      ? list.memberEmails.join(", ")
      : list.ownerEmail || "尚無額外指定 Email";
    currentListMembersEl.textContent = emails;
  }
}

addCollaboratorBtn.addEventListener("click", async () => {
  const list = listsMap.get(currentListId);
  if (!list || list.id === DEFAULT_LIST.id) return;

  const email = addCollaboratorEmailInput.value.trim().toLowerCase();
  if (!email || !email.includes("@")) {
    showToast("請輸入有效的 Google Email");
    return;
  }

  try {
    await updateDoc(doc(db, "lists", list.id), {
      memberEmails: arrayUnion(email),
      updatedAt: serverTimestamp()
    });
    addCollaboratorEmailInput.value = "";
    showToast(`已將 ${email} 加入協作成員！`);
    renderInviteModalContent();
  } catch (err) {
    console.error("Add collaborator error:", err);
    showToast(`加入失敗：${err.message}`);
  }
});

