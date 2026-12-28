"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { User, LogOut, ChevronDown, Settings, Menu, X } from "lucide-react";
import Logo from "./Logo";
import { useState, useRef, useEffect } from "react";
import BottomSheet from "@/components/BottomSheet";
import { useAuth } from "@/context/AuthContext";

export default function Header() {
  const { user, loading, signOut } = useAuth();
  const router = useRouter();
  const [menuOpen, setMenuOpen] = useState(false);
  const [mobileOpen, setMobileOpen] = useState(false);
  const menuRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    function onClick(e: MouseEvent) {
      if (menuRef.current && !menuRef.current.contains(e.target as Node)) {
        setMenuOpen(false);
      }
    }
    document.addEventListener("mousedown", onClick);
    return () => document.removeEventListener("mousedown", onClick);
  }, []);

  return (
    <header className="px-4 sm:px-6 py-4 sm:py-5">
      <div className="max-w-5xl mx-auto flex items-center justify-between">
        <Link href="/" className="flex items-center gap-2 shrink-0">
          <Logo size={40} />
          <span className="font-display font-bold text-lg tracking-tight hand-underline">Audityxe</span>
        </Link>

        <nav aria-label="Main navigation" className="flex items-center gap-2 sm:gap-3">
          <Link
            href="/pricing"
            className="hidden sm:inline-block text-sm font-medium text-text-secondary hover:text-primary transition px-2"
          >
            Pricing
          </Link>

          <Link
            href="/onboarding/welcome"
            className="hidden sm:inline-block text-sm font-medium text-text-secondary hover:text-primary transition px-2"
          >
            Guide
          </Link>

          {loading ? (
            <div className="w-8 h-8 rounded-lg bg-surface2 animate-pulse" />
          ) : user ? (
            <div className="relative" ref={menuRef}>
              <button
                onClick={() => setMenuOpen((v) => !v)}
                className="flex items-center gap-2 pl-1 pr-2.5 py-1 rounded-full glass hover:border-[rgb(var(--color-text-primary)/0.16)] hover:scale-[1.03] transition"
              >
                <div className="w-7 h-7 rounded-full bg-secondary flex items-center justify-center leading-none text-xs font-display font-bold shrink-0">
                  {(user.displayName || user.email || "?").charAt(0).toUpperCase()}
                </div>
                <ChevronDown size={13} className="text-text-secondary shrink-0 self-center" />
              </button>

              {menuOpen && (
                <div className="menu-pop absolute right-0 mt-2 w-48 glass rounded-card py-1.5 z-20">
                  <p className="px-3.5 py-2 text-xs text-text-secondary truncate border-b border-border/60 mb-1">
                    {user.email}
                  </p>
                  <Link
                    href="/account"
                    onClick={() => setMenuOpen(false)}
                    className="flex items-center gap-2 px-3.5 py-2 text-sm hover:bg-[rgb(var(--color-text-primary)/0.07)] transition"
                  >
                    <User size={14} /> Account
                  </Link>
                  <Link
                    href="/settings"
                    onClick={() => setMenuOpen(false)}
                    className="flex items-center gap-2 px-3.5 py-2 text-sm hover:bg-[rgb(var(--color-text-primary)/0.07)] transition"
                  >
                    <Settings size={14} /> Settings
                  </Link>
                  <button
                    onClick={async () => {
                      setMenuOpen(false);
                      try {
                        await signOut();
                      } catch {
                        // Best-effort — still navigate away even if sign-out itself fails.
                      }
                      router.push("/");
                    }}
                    className="w-full flex items-center gap-2 px-3.5 py-2 text-sm text-rose hover:bg-rose/10 transition"
                  >
                    <LogOut size={14} /> Sign out
                  </button>
                </div>
              )}
            </div>
          ) : (
            <>
          <Link
            href="/login"
            className="text-sm font-medium px-3.5 sm:px-4 py-2 rounded-btn glass hover:text-primary transition"
          >
            Sign in
          </Link>
              <Link
                href="/register"
                className="hidden sm:inline-block text-sm font-semibold px-4 py-2 rounded-btn bg-secondary hover:brightness-110 transition"
              >
                Get started
              </Link>
            </>
          )}

          <button
            onClick={() => setMobileOpen((v) => !v)}
            aria-label={mobileOpen ? "Close menu" : "Open menu"}
            aria-expanded={mobileOpen}
            aria-haspopup="dialog"
            className="sm:hidden flex items-center justify-center w-9 h-9 rounded-btn glass"
          >
            {mobileOpen ? <X size={18} /> : <Menu size={18} />}
          </button>
        </nav>
      </div>

      <BottomSheet open={mobileOpen} onClose={() => setMobileOpen(false)} label="Site menu">
        <nav className="stagger flex flex-col gap-1 px-2 pb-2">
          <Link
            href="/pricing"
            onClick={() => setMobileOpen(false)}
            className="px-3 py-3 text-sm text-text-secondary hover:text-primary transition rounded-btn"
          >
            Pricing
          </Link>
          {!user && (
            <Link
              href="/register"
              onClick={() => setMobileOpen(false)}
              className="px-3 py-3 text-sm font-semibold text-primary rounded-btn"
            >
              Get started
            </Link>
          )}
        </nav>
      </BottomSheet>
    </header>
  );
}
