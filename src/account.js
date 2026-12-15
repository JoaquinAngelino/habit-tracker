import { toB64url, fromB64url } from "./crypto.js";
import { VAPID_PUBLIC_KEY, passkeyChallenge, passkeyRegister, passkeySignIn, setReminders } from "./server.js";

export const canRemind = () => Boolean(VAPID_PUBLIC_KEY) && "PushManager" in globalThis && "serviceWorker" in navigator;

const subscription = async () => (await navigator.serviceWorker.ready).pushManager.getSubscription();

// `minutes` are local, as `reminderTimes` gives them: the server reads them in this device's time zone.
export async function setDeviceReminders(session, minutes) {
  if (Notification.permission !== "granted" && (await Notification.requestPermission()) !== "granted") {
    throw Object.assign(new Error("Notifications are blocked"), { code: "errNotify" });
  }
  const registration = await navigator.serviceWorker.ready;
  const current = (await subscription()) ?? (await registration.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: VAPID_PUBLIC_KEY }));
  await setReminders(session, current.endpoint, minutes, Intl.DateTimeFormat().resolvedOptions().timeZone);
}

export async function stopDeviceReminders(session) {
  const current = await subscription();
  if (!current) return;
  await setReminders(session, current.endpoint, []);
  await current.unsubscribe();
}

const zeroBits = (bytes) => {
  const first = bytes.findIndex((byte) => byte);
  return first < 0 ? bytes.length * 8 : first * 8 + Math.clz32(bytes[first]) - 24;
};

// What the server asks for a new account: a number whose SHA-256 with the challenge starts with `bits` zero bits.
async function proofOfWork(challenge, bits) {
  const encoder = new TextEncoder();
  for (let from = 0; ; from += 512) {
    const digests = await Promise.all(Array.from({ length: 512 }, (_, i) => crypto.subtle.digest("SHA-256", encoder.encode(challenge + (from + i)))));
    const found = digests.findIndex((digest) => zeroBits(new Uint8Array(digest)) >= bits);
    if (found >= 0) return String(from + found);
  }
}

// The challenge goes to the browser as bytes; it hands them back, encoded as the server sent them, inside clientDataJSON.
export async function createPasskey(session) {
  const { challenge, workBits } = await passkeyChallenge(session);
  // Worked out while the browser asks for the passkey. Adding one to an account needs none.
  const work = session || !workBits ? undefined : proofOfWork(challenge, workBits);
  work?.catch(() => {});
  const credential = await navigator.credentials.create({
    publicKey: {
      challenge: fromB64url(challenge),
      rp: { name: "Habit Tracker", id: location.hostname },
      user: { id: crypto.getRandomValues(new Uint8Array(16)), name: "Habit Tracker", displayName: "Habit Tracker" },
      pubKeyCredParams: [{ type: "public-key", alg: -7 }],
      authenticatorSelection: { residentKey: "required", userVerification: "required" },
      attestation: "none",
    },
  });
  const body = { credentialId: credential.id, publicKey: toB64url(credential.response.getPublicKey()), clientDataJSON: toB64url(credential.response.clientDataJSON), work: await work };
  return passkeyRegister(body, session);
}

export async function usePasskey() {
  const { challenge } = await passkeyChallenge();
  const { id, response } = await navigator.credentials.get({ publicKey: { challenge: fromB64url(challenge), rpId: location.hostname, userVerification: "required" } });
  return passkeySignIn({
    credentialId: id,
    authenticatorData: toB64url(response.authenticatorData),
    clientDataJSON: toB64url(response.clientDataJSON),
    signature: toB64url(response.signature),
  });
}
