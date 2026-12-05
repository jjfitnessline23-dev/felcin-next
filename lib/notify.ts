"use client";

import { getAuthToken, apiUrl } from "@/lib/authToken";

export async function sendNotification(params: {
  recipientUid: string;
  type: string;
  senderName: string;
  senderId?: string;
  postId?: string;
  isReel?: boolean;
  message?: string;
}) {
  try {
    const token = await getAuthToken();
    await fetch(apiUrl("/api/notify"), {
      method: "POST",
      headers: { "Content-Type": "application/json", ...(token ? { Authorization: `Bearer ${token}` } : {}) },
      body: JSON.stringify(params),
    });
  } catch {}
}

export async function sendLiveNotification(params: {
  hostUid: string;
  hostName: string;
  title?: string | null;
  privacy: string;
}) {
  try {
    const token = await getAuthToken();
    await fetch(apiUrl("/api/notify-live"), {
      method: "POST",
      headers: { "Content-Type": "application/json", ...(token ? { Authorization: `Bearer ${token}` } : {}) },
      body: JSON.stringify(params),
    });
  } catch {}
}
