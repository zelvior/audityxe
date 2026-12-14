"use client";

import { useEffect, useRef } from "react";
import { useAuth } from "@/context/AuthContext";
import { currentPushStatus, syncPushSubscription } from "@/lib/push-client";

/** Notifications are optional. This never redirects or blocks anyone.
 * If a signed-in, verified user has already granted notification
 * permission, their subscription is (re)registered on the server once per
 * session so audit-complete pushes still have a target. Users who haven't
 * granted (or have declined) permission are simply left alone. */
export default function PushGate() {
  const { user, loading, needsEmailVerification, getToken } = useAuth();
  const syncedFor = useRef<string | null>(null);

  useEffect(() => {
    if (loading || !user || needsEmailVerification) return;
    if (currentPushStatus() !== "ready") return;
    if (syncedFor.current === user.uid) return;

    syncedFor.current = user.uid;
    syncPushSubscription(getToken).catch(() => {
      syncedFor.current = null;
    });
  }, [user, loading, needsEmailVerification, getToken]);

  return null;
}
