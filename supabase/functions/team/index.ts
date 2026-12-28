// Adds firms and team members, sets new passwords and changes phone numbers.
//
// Creating a login needs the project's secret key, which must never reach a browser, so
// the app calls this function instead. A firm's admin may use it for people in their own
// firm; a Super Admin may use it to add firms and for the admins of any firm.
//
// Body: { action: "add", id, name, phone, role, password }
//       { action: "update", id, phone?, password? }
//       { action: "add_firm", firm, firmName, id, name, phone, password }

const URL_ = Deno.env.get("SUPABASE_URL")!;
const SECRET = JSON.parse(Deno.env.get("SUPABASE_SECRET_KEYS")!).default;
const PUBLISHABLE = JSON.parse(Deno.env.get("SUPABASE_PUBLISHABLE_KEYS")!).default;

const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, apikey, content-type, x-client-info",
};
const answer = (status: number, body: unknown) =>
  Response.json(body, { status, headers: CORS });

class Refused extends Error {
  constructor(public status: number, message: string) {
    super(message);
  }
}

// deno-lint-ignore no-explicit-any
async function call(path: string, method: string, body: unknown, headers: HeadersInit): Promise<any> {
  const res = await fetch(URL_ + path, {
    method,
    headers: { "Content-Type": "application/json", ...headers },
    body: JSON.stringify(body),
  });
  const data = await res.json().catch(() => null);
  if (!res.ok) {
    throw Object.assign(new Refused(res.status, data?.message || data?.msg || "Something went wrong."), {
      code: data?.error_code || data?.code,
    });
  }
  return data;
}
const asServer = (path: string, method: string, body: unknown) =>
  call(path, method, body, { apikey: SECRET });

const readPerson = async (id: string) =>
  (await call(`/rest/v1/users?id=eq.${id}`, "GET", undefined, { apikey: SECRET }))[0];

// People log in with a phone number. Supabase logins need an email, so each number gets
// one that can't receive mail (".invalid" is reserved for this).
const loginEmail = (phone: string) => `${phone}@cashbook.invalid`;

function checkPhone(phone: unknown) {
  if (!/^[0-9]{10,12}$/.test(String(phone))) throw new Refused(400, "Enter a valid phone number.");
}
function checkId(id: unknown) {
  if (!/^[0-9a-f-]{36}$/.test(String(id))) throw new Refused(400, "The request isn't valid.");
}
function checkPassword(password: unknown) {
  if (typeof password !== "string" || password.length < 8) {
    throw new Refused(400, "The password needs at least 8 characters.");
  }
}

// Makes a login and saves the person who goes with it. The app sends the same ids again if it
// never got the answer to its first try: then the person is already in the right firm.
// deno-lint-ignore no-explicit-any
async function addPerson(d: any, firm: string, save: () => Promise<unknown>) {
  checkPhone(d.phone);
  checkPassword(d.password);
  try {
    await asServer("/auth/v1/admin/users", "POST", {
      id: d.id,
      email: loginEmail(d.phone),
      password: d.password,
      email_confirm: true,
    });
  } catch (e) {
    const person = await readPerson(d.id);
    if (person?.firm === firm) return person;
    if (e instanceof Refused && e.status === 422) {
      throw new Refused(400, "Someone already uses this phone number.");
    }
    throw e;
  }
  try {
    await save();
  } catch (e) {
    await asServer(`/auth/v1/admin/users/${d.id}`, "DELETE", {}); // don't leave half a member
    throw e;
  }
  return await readPerson(d.id);
}

// deno-lint-ignore no-explicit-any
const add = async (caller: string, d: any) =>
  addPerson(d, (await readPerson(caller)).firm, () =>
    asServer("/rest/v1/rpc/team_add", "POST", {
      actor: caller, person: d.id, new_name: d.name, new_phone: d.phone, new_role: d.role,
    }));

// deno-lint-ignore no-explicit-any
function addFirm(caller: string, d: any) {
  checkId(d.firm);
  return addPerson(d, d.firm, () =>
    asServer("/rest/v1/rpc/team_add_firm", "POST", {
      actor: caller, new_firm: d.firm, firm_name: d.firmName,
      person: d.id, admin_name: d.name, admin_phone: d.phone,
    }));
}

// deno-lint-ignore no-explicit-any
async function update(caller: string, d: any) {
  if (d.phone !== undefined) checkPhone(d.phone);
  if (d.password !== undefined) checkPassword(d.password);
  // The password is set with the secret key, so check first that the caller may do this.
  await asServer("/rest/v1/rpc/team_check", "POST", { actor: caller, person: d.id });
  const person = await readPerson(d.id);

  const setPhone = (new_phone: string) =>
    asServer("/rest/v1/rpc/team_set_phone", "POST", { actor: caller, person: d.id, new_phone });
  const newPhone = d.phone !== undefined && d.phone !== person.phone;
  if (newPhone) {
    await setPhone(d.phone).catch((e) => {
      throw e.code === "23505" ? new Refused(400, "Someone already uses this phone number.") : e;
    });
  }
  try {
    if (newPhone || d.password !== undefined) {
      await asServer(`/auth/v1/admin/users/${d.id}`, "PUT", {
        ...(newPhone ? { email: loginEmail(d.phone), email_confirm: true } : {}),
        ...(d.password !== undefined ? { password: d.password } : {}),
      });
    }
  } catch (e) {
    if (newPhone) await setPhone(person.phone); // keep the number and the login the same
    throw e;
  }
  if (d.password !== undefined) {
    await asServer("/rest/v1/rpc/team_password_was_reset", "POST", { actor: caller, person: d.id });
  }
  return await readPerson(d.id);
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response(null, { headers: CORS });
  try {
    const login = req.headers.get("Authorization") || "";
    // Supabase checks the login here, so its contents can be trusted afterwards.
    const ask = async (question: string) =>
      (await call("/rest/v1/rpc/" + question, "POST", {}, { apikey: PUBLISHABLE, Authorization: login })) === true;
    const [isAdmin, isSuper] = await Promise.all([ask("i_am_admin"), ask("i_am_super_admin")]);
    if (!isAdmin && !isSuper) throw new Refused(403, "Only the admin can do that.");
    const claims = login.split(".")[1].replace(/-/g, "+").replace(/_/g, "/");
    const caller = JSON.parse(atob(claims)).sub;

    const d = await req.json();
    checkId(d.id);
    if (d.action === "add" && isAdmin) return answer(200, await add(caller, d));
    if (d.action === "add_firm" && isSuper) return answer(200, await addFirm(caller, d));
    if (d.action === "update") return answer(200, await update(caller, d));
    throw new Refused(400, "The request isn't valid.");
  } catch (e) {
    if (e instanceof Refused) return answer(e.status, { message: e.message });
    console.error(e);
    return answer(500, { message: "Something went wrong on the server." });
  }
});
