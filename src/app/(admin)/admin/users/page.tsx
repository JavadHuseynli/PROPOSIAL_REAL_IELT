"use client";

import { useEffect, useState } from "react";
import * as XLSX from "xlsx";
import { ROLE_LABELS } from "@/lib/constants";

interface Group {
  id: string;
  name: string;
}

interface User {
  id: string;
  email: string;
  name: string;
  fin: string | null;
  role: string;
  groupId: string | null;
  group: Group | null;
  createdAt: string;
}

const ROLES = ["ALL", "ADMIN", "DEAN", "TEACHER", "STUDENT"] as const;
const ROLE_TAB_LABELS: Record<string, string> = {
  ALL: "Hamısı",
  ...ROLE_LABELS,
};

const emptyForm = {
  name: "",
  email: "",
  password: "",
  fin: "",
  role: "STUDENT",
  groupId: "",
  teacherGroupIds: [] as string[],
};

export default function AdminUsersPage() {
  const [users, setUsers] = useState<User[]>([]);
  const [groups, setGroups] = useState<Group[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [activeTab, setActiveTab] = useState<string>("ALL");
  const [searchName, setSearchName] = useState("");
  const [filterGroupId, setFilterGroupId] = useState<string>("ALL");
  const [showModal, setShowModal] = useState(false);
  const [editingUser, setEditingUser] = useState<User | null>(null);
  const [form, setForm] = useState(emptyForm);
  const [submitting, setSubmitting] = useState(false);
  const [formError, setFormError] = useState("");

  // Excel import
  const [showImportModal, setShowImportModal] = useState(false);
  const [importFile, setImportFile] = useState<File | null>(null);
  const [importGroupId, setImportGroupId] = useState("");
  const [importing, setImporting] = useState(false);
  const [importResult, setImportResult] = useState<{
    total: number; success: number; failed: number;
    results: { name: string; fin: string; group?: string; status: string }[];
  } | null>(null);

  const fetchUsers = async () => {
    try {
      const res = await fetch("/api/users");
      if (!res.ok) throw new Error("İstifadəçiləri yükləmək mümkün olmadı");
      const data = await res.json();
      setUsers(data);
    } catch (err: any) {
      setError(err.message);
    }
  };

  const fetchGroups = async () => {
    try {
      const res = await fetch("/api/groups");
      if (!res.ok) return;
      const data = await res.json();
      setGroups(data);
    } catch {}
  };

  useEffect(() => {
    Promise.all([fetchUsers(), fetchGroups()]).finally(() => setLoading(false));
  }, []);

  const openCreateModal = () => {
    setEditingUser(null);
    setForm(emptyForm);
    setFormError("");
    setShowModal(true);
  };

  const openEditModal = async (user: User) => {
    setEditingUser(user);
    let teacherGroupIds: string[] = [];
    if (user.role === "TEACHER") {
      try {
        const res = await fetch(`/api/users/${user.id}`);
        if (res.ok) {
          const data = await res.json();
          teacherGroupIds = (data.teacherOfGroups || []).map((g: Group) => g.id);
        }
      } catch {}
    }
    setForm({
      name: user.name,
      email: user.email,
      password: "",
      fin: user.fin || "",
      role: user.role,
      groupId: user.groupId || "",
      teacherGroupIds,
    });
    setFormError("");
    setShowModal(true);
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setSubmitting(true);
    setFormError("");

    try {
      if (editingUser) {
        const res = await fetch(`/api/users/${editingUser.id}`, {
          method: "PUT",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            name: form.name,
            email: form.email,
            fin: form.fin || null,
            role: form.role,
            groupId: form.role === "STUDENT" ? (form.groupId || null) : undefined,
            ...(form.role === "TEACHER" && { teacherGroupIds: form.teacherGroupIds }),
            ...(form.password.trim() && { password: form.password }),
          }),
        });
        if (!res.ok) {
          const data = await res.json().catch(() => ({}));
          throw new Error(data.error || `Yeniləmə uğursuz oldu (HTTP ${res.status})`);
        }
      } else {
        // For students: password defaults to FIN code
        const password = form.password || form.fin;
        if (!password) {
          setFormError("Şifrə və ya FIN kod tələb olunur");
          setSubmitting(false);
          return;
        }
        const res = await fetch("/api/users", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            name: form.name,
            email: form.email || undefined,
            password,
            fin: form.fin || undefined,
            role: form.role,
            groupId: form.groupId || null,
          }),
        });
        if (!res.ok) {
          const data = await res.json().catch(() => ({}));
          throw new Error(data.error || `Yaratma uğursuz oldu (HTTP ${res.status})`);
        }
      }

      setShowModal(false);
      await fetchUsers();
    } catch (err: any) {
      setFormError(err.message);
    } finally {
      setSubmitting(false);
    }
  };

  const handleImport = async () => {
    if (!importFile) return;
    setImporting(true);
    setImportResult(null);
    try {
      const fd = new FormData();
      fd.append("file", importFile);
      if (importGroupId) fd.append("groupId", importGroupId);
      const res = await fetch("/api/users/import", { method: "POST", body: fd });
      const text = await res.text();
      let data: any = {};
      try { data = text ? JSON.parse(text) : {}; } catch { data = { error: `Server xətası (HTTP ${res.status})` }; }
      if (!res.ok) throw new Error(data.error || `İdxal alınmadı (HTTP ${res.status})`);
      setImportResult(data);
      await Promise.all([fetchUsers(), fetchGroups()]);
    } catch (err: any) {
      setImportResult({ total: 0, success: 0, failed: 1, results: [{ name: "", fin: "", status: err.message }] });
    } finally {
      setImporting(false);
    }
  };

  const handleDelete = async (userId: string) => {
    if (!confirm("Bu istifadəçini silmək istədiyinizdən əminsiniz?")) return;
    try {
      const res = await fetch(`/api/users/${userId}`, { method: "DELETE" });
      if (!res.ok) throw new Error("Silmə uğursuz oldu");
      await fetchUsers();
    } catch (err: any) {
      setError(err.message);
    }
  };

  const filteredUsers = users.filter((u) => {
    if (activeTab !== "ALL" && u.role !== activeTab) return false;
    if (filterGroupId !== "ALL") {
      if (filterGroupId === "NONE" && u.groupId) return false;
      if (filterGroupId !== "NONE" && u.groupId !== filterGroupId) return false;
    }
    if (searchName.trim()) {
      const q = searchName.trim().toLowerCase();
      if (!u.name.toLowerCase().includes(q) && !(u.fin || "").toLowerCase().includes(q)) return false;
    }
    return true;
  });

  const exportXLSX = () => {
    const data = filteredUsers.map((u) => ({
      "Ad": u.name,
      "FIN": u.fin || "",
      "Email": u.email || "",
      "Rol": ROLE_LABELS[u.role] || u.role,
      "Qrup": u.group?.name || "",
    }));
    const ws = XLSX.utils.json_to_sheet(data);
    ws["!cols"] = [{ wch: 30 }, { wch: 22 }, { wch: 28 }, { wch: 12 }, { wch: 10 }];
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, "Istifadeciler");
    XLSX.writeFile(wb, `istifadeciler-${new Date().toISOString().slice(0, 10)}.xlsx`);
  };

  if (loading) {
    return (
      <div className="flex h-64 items-center justify-center">
        <div className="text-muted-foreground">Yüklənir...</div>
      </div>
    );
  }

  if (error) {
    return (
      <div className="rounded-lg border border-destructive bg-destructive/10 p-4 text-destructive">
        {error}
      </div>
    );
  }

  return (
    <div>
      <div className="mb-6 flex items-center justify-between">
        <h1 className="text-2xl font-bold text-foreground">İstifadəçilər</h1>
        <div className="flex gap-2">
          <button
            onClick={exportXLSX}
            className="rounded-md border border-border bg-card px-4 py-2 text-sm font-medium text-foreground hover:bg-muted"
          >
            Excel Export ({filteredUsers.length})
          </button>
          <button
            onClick={() => { setShowImportModal(true); setImportResult(null); setImportFile(null); setImportGroupId(""); }}
            className="rounded-md border border-primary bg-primary/5 px-4 py-2 text-sm font-medium text-primary hover:bg-primary/10"
          >
            İstifadəçiləri əlavə et (Excel)
          </button>
          <button
            onClick={openCreateModal}
            className="rounded-md bg-primary px-4 py-2 text-sm font-medium text-primary-foreground hover:bg-primary/90"
          >
            Yeni İstifadəçi
          </button>
        </div>
      </div>

      {/* Role filter tabs */}
      <div className="mb-4 flex gap-1 rounded-lg border border-border bg-muted/50 p-1">
        {ROLES.map((role) => (
          <button
            key={role}
            onClick={() => setActiveTab(role)}
            className={`rounded-md px-3 py-1.5 text-sm font-medium transition-colors ${
              activeTab === role
                ? "bg-primary text-primary-foreground"
                : "text-muted-foreground hover:bg-accent hover:text-accent-foreground"
            }`}
          >
            {ROLE_TAB_LABELS[role]}{" "}
            <span className="ml-1 opacity-70">
              ({role === "ALL" ? users.length : users.filter((u) => u.role === role).length})
            </span>
          </button>
        ))}
      </div>

      {/* Search + group filter */}
      <div className="mb-4 flex flex-wrap gap-3">
        <input
          type="text"
          placeholder="Ad və ya FIN axtar..."
          value={searchName}
          onChange={(e) => setSearchName(e.target.value)}
          className="min-w-[240px] flex-1 rounded-md border border-input bg-background px-3 py-2 text-sm text-foreground focus:outline-none focus:ring-2 focus:ring-ring"
        />
        <select
          value={filterGroupId}
          onChange={(e) => setFilterGroupId(e.target.value)}
          className="min-w-[200px] rounded-md border border-input bg-background px-3 py-2 text-sm text-foreground focus:outline-none focus:ring-2 focus:ring-ring"
        >
          <option value="ALL">Bütün qruplar</option>
          <option value="NONE">Qrupsuz</option>
          {groups.map((g) => (
            <option key={g.id} value={g.id}>{g.name}</option>
          ))}
        </select>
      </div>

      {/* Users table */}
      <div className="overflow-hidden rounded-lg border border-border bg-card">
        <table className="w-full text-left text-sm">
          <thead className="border-b border-border bg-muted/50">
            <tr>
              <th className="px-4 py-3 font-medium text-muted-foreground">Ad</th>
              <th className="px-4 py-3 font-medium text-muted-foreground">FIN</th>
              <th className="px-4 py-3 font-medium text-muted-foreground">Email</th>
              <th className="px-4 py-3 font-medium text-muted-foreground">Rol</th>
              <th className="px-4 py-3 font-medium text-muted-foreground">Qrup</th>
              <th className="px-4 py-3 font-medium text-muted-foreground">Əməliyyatlar</th>
            </tr>
          </thead>
          <tbody>
            {filteredUsers.map((user) => (
              <tr key={user.id} className="border-b border-border last:border-0">
                <td className="px-4 py-3 font-medium text-foreground">{user.name}</td>
                <td className="px-4 py-3 font-mono text-foreground">{user.fin || "—"}</td>
                <td className="px-4 py-3 text-foreground">{user.role === "STUDENT" ? "—" : user.email}</td>
                <td className="px-4 py-3">
                  <span className="inline-block rounded-full bg-muted px-2.5 py-0.5 text-xs font-medium text-muted-foreground">
                    {ROLE_LABELS[user.role] || user.role}
                  </span>
                </td>
                <td className="px-4 py-3 text-foreground">{user.group?.name || "—"}</td>
                <td className="px-4 py-3">
                  <div className="flex gap-2">
                    <button
                      onClick={() => openEditModal(user)}
                      className="rounded-md border border-border px-3 py-1 text-xs font-medium text-foreground hover:bg-muted"
                    >
                      Redaktə
                    </button>
                    <button
                      onClick={() => handleDelete(user.id)}
                      className="rounded-md border border-destructive px-3 py-1 text-xs font-medium text-destructive hover:bg-destructive/10"
                    >
                      Sil
                    </button>
                  </div>
                </td>
              </tr>
            ))}
            {filteredUsers.length === 0 && (
              <tr>
                <td colSpan={6} className="px-4 py-6 text-center text-muted-foreground">
                  İstifadəçi tapılmadı
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>

      {/* Modal */}
      {showModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50">
          <div className="w-full max-w-md rounded-lg border border-border bg-card p-6 shadow-lg">
            <h2 className="mb-4 text-lg font-semibold text-foreground">
              {editingUser ? "İstifadəçini Redaktə Et" : "Yeni İstifadəçi"}
            </h2>

            {formError && (
              <div className="mb-4 rounded-md bg-destructive/10 p-3 text-sm text-destructive">
                {formError}
              </div>
            )}

            <form onSubmit={handleSubmit} className="space-y-4">
              <div>
                <label className="mb-1 block text-sm font-medium text-foreground">Ad</label>
                <input
                  type="text"
                  required
                  value={form.name}
                  onChange={(e) => setForm({ ...form, name: e.target.value })}
                  className="w-full rounded-md border border-input bg-background px-3 py-2 text-sm text-foreground focus:outline-none focus:ring-2 focus:ring-ring"
                />
              </div>

              {(form.role === "STUDENT" || form.role === "TEACHER") && (
                <div>
                  <label className="mb-1 block text-sm font-medium text-foreground">
                    FIN Kod {form.role === "STUDENT" && <span className="text-destructive">*</span>}
                  </label>
                  <input
                    type="text"
                    value={form.fin}
                    onChange={(e) => setForm({ ...form, fin: e.target.value.toUpperCase() })}
                    placeholder="Məs: 5KH2F7N"
                    className="w-full rounded-md border border-input bg-background px-3 py-2 font-mono text-sm text-foreground focus:outline-none focus:ring-2 focus:ring-ring"
                  />
                </div>
              )}

              {(form.role === "ADMIN" || form.role === "DEAN" || form.role === "TEACHER") && (
                <div>
                  <label className="mb-1 block text-sm font-medium text-foreground">
                    Email <span className="text-xs text-muted-foreground">(istəyə bağlı)</span>
                  </label>
                  <input
                    type="text"
                    inputMode="email"
                    autoComplete="off"
                    value={form.email}
                    onChange={(e) => setForm({ ...form, email: e.target.value })}
                    className="w-full rounded-md border border-input bg-background px-3 py-2 text-sm text-foreground focus:outline-none focus:ring-2 focus:ring-ring"
                  />
                </div>
              )}

              {form.role === "STUDENT" && (
                <div>
                  <label className="mb-1 block text-sm font-medium text-foreground">Qrup</label>
                  <select
                    value={form.groupId}
                    onChange={(e) => setForm({ ...form, groupId: e.target.value })}
                    className="w-full rounded-md border border-input bg-background px-3 py-2 text-sm text-foreground focus:outline-none focus:ring-2 focus:ring-ring"
                  >
                    <option value="">Qrup seçin</option>
                    {groups.map((g) => (
                      <option key={g.id} value={g.id}>{g.name}</option>
                    ))}
                  </select>
                </div>
              )}

              {form.role === "TEACHER" && (
                <div>
                  <label className="mb-1 block text-sm font-medium text-foreground">
                    Qruplar <span className="text-xs text-muted-foreground">(bir neçəsini seçmək olar)</span>
                  </label>
                  <div className="max-h-40 overflow-y-auto rounded-md border border-input bg-background p-2 space-y-1">
                    {groups.map((g) => (
                      <label key={g.id} className="flex items-center gap-2 rounded px-2 py-1 hover:bg-muted cursor-pointer">
                        <input
                          type="checkbox"
                          checked={form.teacherGroupIds.includes(g.id)}
                          onChange={(e) => {
                            const ids = e.target.checked
                              ? [...form.teacherGroupIds, g.id]
                              : form.teacherGroupIds.filter((id) => id !== g.id);
                            setForm({ ...form, teacherGroupIds: ids });
                          }}
                          className="rounded"
                        />
                        <span className="text-sm text-foreground">{g.name}</span>
                      </label>
                    ))}
                    {groups.length === 0 && (
                      <p className="px-2 py-1 text-xs text-muted-foreground">Qrup yoxdur</p>
                    )}
                  </div>
                  {form.teacherGroupIds.length > 0 && (
                    <p className="mt-1 text-xs text-muted-foreground">
                      {form.teacherGroupIds.length} qrup seçilib
                    </p>
                  )}
                </div>
              )}

              <div>
                <label className="mb-1 block text-sm font-medium text-foreground">
                  Şifrə{" "}
                  {editingUser ? (
                    <span className="text-xs text-muted-foreground">(boş qalsa dəyişməz)</span>
                  ) : (
                    (form.role === "STUDENT" || form.role === "TEACHER") && (
                      <span className="text-xs text-muted-foreground">(boş qalsa FIN kod olacaq)</span>
                    )
                  )}
                </label>
                <input
                  type="password"
                  value={form.password}
                  onChange={(e) => setForm({ ...form, password: e.target.value })}
                  placeholder={editingUser ? "Yeni şifrə (boş qalsa dəyişməz)" : "Boş qalsa FIN kod şifrə olacaq"}
                  className="w-full rounded-md border border-input bg-background px-3 py-2 text-sm text-foreground focus:outline-none focus:ring-2 focus:ring-ring"
                />
              </div>

              <div>
                <label className="mb-1 block text-sm font-medium text-foreground">Rol</label>
                <select
                  value={form.role}
                  onChange={(e) => setForm({ ...form, role: e.target.value })}
                  className="w-full rounded-md border border-input bg-background px-3 py-2 text-sm text-foreground focus:outline-none focus:ring-2 focus:ring-ring"
                >
                  {Object.entries(ROLE_LABELS).map(([value, label]) => (
                    <option key={value} value={value}>
                      {label}
                    </option>
                  ))}
                </select>
              </div>

              <div className="flex justify-end gap-3 pt-2">
                <button
                  type="button"
                  onClick={() => setShowModal(false)}
                  className="rounded-md border border-border px-4 py-2 text-sm font-medium text-foreground hover:bg-muted"
                >
                  Ləğv et
                </button>
                <button
                  type="submit"
                  disabled={submitting}
                  className="rounded-md bg-primary px-4 py-2 text-sm font-medium text-primary-foreground hover:bg-primary/90 disabled:opacity-50"
                >
                  {submitting ? "Gözləyin..." : editingUser ? "Yenilə" : "Yarat"}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Excel Import Modal */}
      {showImportModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50">
          <div className="w-full max-w-lg rounded-lg border border-border bg-card p-6 shadow-lg">
            <h2 className="mb-4 text-lg font-semibold text-foreground">
              İstifadəçiləri Excel ilə əlavə et
            </h2>

            {!importResult ? (
              <div className="space-y-4">
                <div className="rounded-md border border-dashed border-border bg-muted/30 p-6 text-center">
                  <p className="mb-3 text-sm text-muted-foreground">
                    Sütunlar: <b>Ad Soyad</b>, <b>FIN</b> və istəyə görə <b>Qrup</b>.
                  </p>
                  <p className="mb-3 text-xs text-muted-foreground">
                    Tələbə FIN kodu ilə daxil olur, ilk parol da FIN kodudur. Olmayan qrup avtomatik yaradılır.
                  </p>
                  <a
                    href="/api/users/template"
                    className="inline-block rounded-md border border-primary bg-primary/5 px-4 py-2 text-sm font-medium text-primary hover:bg-primary/10"
                  >
                    Şablonu yüklə (.xlsx)
                  </a>
                </div>

                <div>
                  <label className="mb-1 block text-sm font-medium text-foreground">Excel faylı</label>
                  <input
                    type="file"
                    accept=".xlsx,.xls"
                    onChange={(e) => setImportFile(e.target.files?.[0] || null)}
                    className="w-full rounded-md border border-input bg-background px-3 py-2 text-sm text-foreground file:mr-3 file:rounded file:border-0 file:bg-primary/10 file:px-3 file:py-1 file:text-sm file:text-primary"
                  />
                </div>

                <div>
                  <label className="mb-1 block text-sm font-medium text-foreground">Qrup</label>
                  <select
                    value={importGroupId}
                    onChange={(e) => setImportGroupId(e.target.value)}
                    className="w-full rounded-md border border-input bg-background px-3 py-2 text-sm text-foreground focus:outline-none focus:ring-2 focus:ring-ring"
                  >
                    <option value="">Excel-dəki “Qrup” sütununa görə</option>
                    {groups.map((g) => (
                      <option key={g.id} value={g.id}>{g.name}</option>
                    ))}
                  </select>
                </div>

                <div className="flex justify-end gap-3 pt-2">
                  <button
                    onClick={() => setShowImportModal(false)}
                    className="rounded-md border border-border px-4 py-2 text-sm font-medium text-foreground hover:bg-muted"
                  >
                    Ləğv et
                  </button>
                  <button
                    onClick={handleImport}
                    disabled={!importFile || importing}
                    className="rounded-md bg-primary px-4 py-2 text-sm font-medium text-primary-foreground hover:bg-primary/90 disabled:opacity-50"
                  >
                    {importing ? "Əlavə edilir..." : "Əlavə et"}
                  </button>
                </div>
              </div>
            ) : (
              <div className="space-y-4">
                {/* Result summary */}
                <div className="grid grid-cols-3 gap-3">
                  <div className="rounded-md bg-muted p-3 text-center">
                    <p className="text-2xl font-bold text-foreground">{importResult.total}</p>
                    <p className="text-xs text-muted-foreground">Ümumi</p>
                  </div>
                  <div className="rounded-md bg-green-50 p-3 text-center">
                    <p className="text-2xl font-bold text-green-700">{importResult.success}</p>
                    <p className="text-xs text-green-600">Uğurlu</p>
                  </div>
                  <div className="rounded-md bg-red-50 p-3 text-center">
                    <p className="text-2xl font-bold text-red-700">{importResult.failed}</p>
                    <p className="text-xs text-red-600">Uğursuz</p>
                  </div>
                </div>

                {/* Detail table */}
                <div className="max-h-64 overflow-y-auto rounded-md border border-border">
                  <table className="w-full text-left text-sm">
                    <thead className="sticky top-0 border-b border-border bg-muted">
                      <tr>
                        <th className="px-3 py-2 font-medium text-muted-foreground">Ad</th>
                        <th className="px-3 py-2 font-medium text-muted-foreground">FIN</th>
                        <th className="px-3 py-2 font-medium text-muted-foreground">Qrup</th>
                        <th className="px-3 py-2 font-medium text-muted-foreground">Nəticə</th>
                      </tr>
                    </thead>
                    <tbody>
                      {importResult.results.map((r, i) => (
                        <tr key={i} className="border-b border-border last:border-0">
                          <td className="px-3 py-2 text-foreground">{r.name || "?"}</td>
                          <td className="px-3 py-2 font-mono text-foreground">{r.fin || "?"}</td>
                          <td className="px-3 py-2 text-foreground">{r.group || "—"}</td>
                          <td className="px-3 py-2">
                            <span className={`rounded-full px-2 py-0.5 text-xs font-medium ${
                              r.status === "Ugurla yaradildi" ? "bg-green-100 text-green-700" : "bg-red-100 text-red-700"
                            }`}>
                              {r.status === "Ugurla yaradildi" ? "Uğurla yaradıldı" : r.status}
                            </span>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>

                <div className="flex justify-end">
                  <button
                    onClick={() => setShowImportModal(false)}
                    className="rounded-md bg-primary px-4 py-2 text-sm font-medium text-primary-foreground hover:bg-primary/90"
                  >
                    Bağla
                  </button>
                </div>
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
