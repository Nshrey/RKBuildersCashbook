// Adds team members, sets new passwords and changes phone numbers.
//
// Creating a login needs the project's secret key, which must never reach a browser, so
// the app calls this function instead. Only an active admin may use it, and only for people
// in their own firm.
//
// Body: { action: "add", id, name, phone, role, password }
//       { action: "update", id, phone?, password? }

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

// With the admin's login the database only shows people in the admin's own firm.
const readPerson = async (id: string, login: string) =>
  (await call(`/rest/v1/users?id=eq.${id}`, "GET", undefined, { apikey: PUBLISHABLE, Authorization: login }))[0];

// People log in with a phone number. Supabase logins need an email, so each number gets
// one that can't receive mail (".invalid" is reserved for this).
const loginEmail = (phone: string) => `${phone}@cashbook.invalid`;

function checkPhone(phone: unknown) {
  if (!/^[0-9]{10,12}$/.test(String(phone))) throw new Refused(400, "Enter a valid phone number.");
}
function checkPassword(password: unknown) {
  if (typeof password !== "string" || password.length < 8) {
    throw new Refused(400, "The password needs at least 8 characters.");
  }
}

// deno-lint-ignore no-explicit-any
async function add(admin: string, login: string, d: any) {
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
    // The app sends the same id again if it never got the answer to its first try.
    const person = await readPerson(d.id, login);
    if (person) return person;
    if (e instanceof Refused && e.status === 422) {
      throw new Refused(400, "Someone already uses this phone number.");
    }
    throw e;
  }
  try {
    return (await asServer("/rest/v1/rpc/team_add", "POST", {
      actor: admin, person: d.id, new_name: d.name, new_phone: d.phone, new_role: d.role,
    }))[0];
  } catch (e) {
    await asServer(`/auth/v1/admin/users/${d.id}`, "DELETE", {}); // don't leave half a member
    throw e;
  }
}

// deno-lint-ignore no-explicit-any
async function update(admin: string, login: string, d: any) {
  if (d.phone !== undefined) checkPhone(d.phone);
  if (d.password !== undefined) checkPassword(d.password);
  const person = await readPerson(d.id, login);
  if (!person) throw new Refused(404, "This person no longer exists.");

  const setPhone = (new_phone: string) =>
    asServer("/rest/v1/rpc/team_set_phone", "POST", { actor: admin, person: d.id, new_phone });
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
    await asServer("/rest/v1/rpc/team_password_was_reset", "POST", { actor: admin, person: d.id });
  }
  // Not read again: an admin who sets their own password here has just been logged out.
  return { ...person, ...(newPhone ? { phone: d.phone } : {}) };
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response(null, { headers: CORS });
  try {
    const login = req.headers.get("Authorization") || "";
    // Supabase checks the login here, so its contents can be trusted afterwards.
    const isAdmin = await call("/rest/v1/rpc/i_am_admin", "POST", {}, {
      apikey: PUBLISHABLE, Authorization: login,
    });
    if (isAdmin !== true) throw new Refused(403, "Only the admin can do that.");
    const claims = login.split(".")[1].replace(/-/g, "+").replace(/_/g, "/");
    const admin = JSON.parse(atob(claims)).sub;

    const d = await req.json();
    if (!/^[0-9a-f-]{36}$/.test(String(d.id))) throw new Refused(400, "The request isn't valid.");
    if (d.action === "add") return answer(200, await add(admin, login, d));
    if (d.action === "update") return answer(200, await update(admin, login, d));
    throw new Refused(400, "The request isn't valid.");
  } catch (e) {
    if (e instanceof Refused) return answer(e.status, { message: e.message });
    console.error(e);
    return answer(500, { message: "Something went wrong on the server." });
  }
});
