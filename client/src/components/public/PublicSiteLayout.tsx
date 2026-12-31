import React, { useState } from "react";
import { Link, useLocation } from "wouter";
import { CheckCircle2, Headphones, Loader2, Mail, Menu, Send, X } from "lucide-react";
import { resolveApiUrl } from "@/utils/environment";
import { DEFAULT_APP_BRANDING, useAppBranding } from "@/lib/domainIcons";

interface PublicSiteLayoutProps {
  children: React.ReactNode;
  heroLeft?: React.ReactNode;
  onLoginClick?: () => void;
}

const NAV_LINKS = [
  { href: "/", label: "Accueil" },
];

export function SupportContactCard() {
  const [senderName, setSenderName] = useState("");
  const [senderContact, setSenderContact] = useState("");
  const [subject, setSubject] = useState("");
  const [content, setContent] = useState("");
  const [sendingSupport, setSendingSupport] = useState(false);
  const [supportStatus, setSupportStatus] = useState<{
    type: "success" | "error";
    text: string;
  } | null>(null);

  const handleSubmitSupport = async (e: React.FormEvent) => {
    e.preventDefault();
    setSupportStatus(null);
    if (!senderName.trim() || !senderContact.trim() || !content.trim()) {
      setSupportStatus({
        type: "error",
        text: "Veuillez renseigner votre nom, votre contact (email ou téléphone) et votre message.",
      });
      return;
    }

    try {
      setSendingSupport(true);
      const res = await fetch(resolveApiUrl("/api/public/support-contact"), {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          senderName: senderName.trim(),
          senderContact: senderContact.trim(),
          subject: subject.trim(),
          content: content.trim(),
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setSupportStatus({
          type: "error",
          text: data?.message || "Impossible d'envoyer votre message pour le moment.",
        });
        return;
      }

      setSenderName("");
      setSenderContact("");
      setSubject("");
      setContent("");
      setSupportStatus({
        type: "success",
        text: data?.message || "Votre message a bien été transmis à l’équipe support.",
      });
    } catch {
      setSupportStatus({
        type: "error",
        text: "Erreur réseau lors de l'envoi du message au support.",
      });
    } finally {
      setSendingSupport(false);
    }
  };

  return (
    <div className="bg-slate-900 text-slate-200 rounded-2xl border border-slate-700/80 shadow-xl p-4 sm:p-5">
      <div className="flex items-center gap-2.5 pb-2.5 border-b border-slate-800">
        <div className="w-8 h-8 rounded-lg bg-slate-800 border border-slate-700 flex items-center justify-center shrink-0">
          <Headphones className="w-4 h-4 text-emerald-400" />
        </div>
        <div>
          <h2 className="text-sm sm:text-base font-bold text-white leading-tight">Contact Support</h2>
          <p className="text-[11px] sm:text-xs text-slate-400">
            Message direct à l&apos;équipe support SYSCoDi
          </p>
        </div>
      </div>

      <form onSubmit={handleSubmitSupport} className="mt-3 space-y-2">
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-1 xl:grid-cols-2 gap-2">
          <input
            type="text"
            value={senderName}
            onChange={(e) => setSenderName(e.target.value)}
            placeholder="Votre nom complet *"
            maxLength={120}
            className="w-full rounded-lg border border-slate-700 bg-slate-800/90 px-3 py-1.5 text-sm text-white placeholder:text-slate-400 focus:bg-slate-800 focus:border-emerald-500 focus:outline-none"
            required
          />
          <input
            type="text"
            value={senderContact}
            onChange={(e) => setSenderContact(e.target.value)}
            placeholder="Email ou téléphone *"
            maxLength={160}
            className="w-full rounded-lg border border-slate-700 bg-slate-800/90 px-3 py-1.5 text-sm text-white placeholder:text-slate-400 focus:bg-slate-800 focus:border-emerald-500 focus:outline-none"
            required
          />
        </div>
        <input
          type="text"
          value={subject}
          onChange={(e) => setSubject(e.target.value)}
          placeholder="Objet (optionnel)"
          maxLength={160}
          className="w-full rounded-lg border border-slate-700 bg-slate-800/90 px-3 py-1.5 text-sm text-white placeholder:text-slate-400 focus:bg-slate-800 focus:border-emerald-500 focus:outline-none"
        />
        <textarea
          rows={2}
          value={content}
          onChange={(e) => setContent(e.target.value)}
          placeholder="Écrivez votre message pour l'équipe support *"
          maxLength={2000}
          className="w-full rounded-lg border border-slate-700 bg-slate-800/90 px-3 py-1.5 text-sm text-white placeholder:text-slate-400 focus:bg-slate-800 focus:border-emerald-500 focus:outline-none resize-none"
          required
        />

        {supportStatus && (
          <div
            className={`rounded-lg px-3 py-1.5 text-xs flex items-center gap-2 ${
              supportStatus.type === "success"
                ? "bg-emerald-950/70 border border-emerald-700 text-emerald-200"
                : "bg-red-950/70 border border-red-800 text-red-200"
            }`}
          >
            {supportStatus.type === "success" && (
              <CheckCircle2 className="w-4 h-4 shrink-0 text-emerald-400" />
            )}
            <span>{supportStatus.text}</span>
          </div>
        )}

        <button
          type="submit"
          disabled={sendingSupport}
          className="w-full inline-flex items-center justify-center gap-2 rounded-xl bg-emerald-600 hover:bg-emerald-500 px-4 py-2 text-sm font-semibold text-white shadow-sm transition-colors disabled:opacity-50"
        >
          {sendingSupport ? (
            <>
              <Loader2 className="w-4 h-4 animate-spin" />
              <span>Envoi en cours...</span>
            </>
          ) : (
            <>
              <Send className="w-4 h-4" />
              <span>Envoyer au Support</span>
            </>
          )}
        </button>
      </form>
    </div>
  );
}

export default function PublicSiteLayout({ children, heroLeft, onLoginClick }: PublicSiteLayoutProps) {
  const [location, setLocation] = useLocation();
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const branding = useAppBranding();
  const publicLogoSrc =
    branding.appLogoUrl && branding.appLogoUrl !== DEFAULT_APP_BRANDING.appLogoUrl
      ? branding.appLogoUrl
      : "/syscodi-logo-flat.webp";

  const handleLogin = () => {
    setMobileMenuOpen(false);
    if (onLoginClick) {
      onLoginClick();
    } else {
      setLocation("/");
    }
  };

  return (
    <div className="h-dvh overflow-y-auto overflow-x-hidden no-scrollbar flex flex-col bg-slate-50 text-slate-900">
      <header
        className="sticky top-0 z-40 shrink-0 bg-white/95 backdrop-blur border-b border-slate-200"
        style={{ paddingTop: "env(safe-area-inset-top, 0px)" }}
      >
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
          <div className="flex items-center justify-between h-14">
            <Link href="/" className="flex items-center gap-3 focus:outline-none">
              <img
                src={publicLogoSrc}
                alt={`Logo ${branding.appName}`}
                width={44}
                height={44}
                decoding="async"
                className="w-11 h-11 object-contain shrink-0"
              />
              <div className="leading-tight">
                <span className="block text-lg font-bold tracking-tight text-emerald-900">{branding.appName}</span>
                <span className="hidden sm:block text-xs text-slate-500">
                  {branding.appSubtitle}
                </span>
              </div>
            </Link>

            <nav aria-label="Navigation principale" className="hidden md:flex items-center gap-1">
              {NAV_LINKS.map((item) => {
                const isActive = location === item.href;
                return (
                  <Link
                    key={item.href}
                    href={item.href}
                    className={`px-3 py-2 rounded-lg text-sm font-medium transition-colors ${
                      isActive
                        ? "bg-emerald-50 text-emerald-800"
                        : "text-slate-600 hover:text-emerald-800 hover:bg-slate-100"
                    }`}
                  >
                    {item.label}
                  </Link>
                );
              })}
            </nav>

            <button
              type="button"
              aria-label={mobileMenuOpen ? "Fermer le menu" : "Ouvrir le menu"}
              aria-expanded={mobileMenuOpen}
              onClick={() => setMobileMenuOpen((v) => !v)}
              className="md:hidden inline-flex items-center justify-center p-2 rounded-lg text-slate-600 hover:bg-slate-100"
            >
              {mobileMenuOpen ? <X className="w-5 h-5" /> : <Menu className="w-5 h-5" />}
            </button>
          </div>

          {mobileMenuOpen && (
            <nav aria-label="Navigation mobile" className="md:hidden pb-4 pt-2 border-t border-slate-100 space-y-1">
              {NAV_LINKS.map((item) => {
                const isActive = location === item.href;
                return (
                  <Link
                    key={item.href}
                    href={item.href}
                    onClick={() => setMobileMenuOpen(false)}
                    className={`block px-3 py-2 rounded-lg text-sm font-medium ${
                      isActive
                        ? "bg-emerald-50 text-emerald-800"
                        : "text-slate-700 hover:bg-slate-100"
                    }`}
                  >
                    {item.label}
                  </Link>
                );
              })}
            </nav>
          )}
        </div>
      </header>

      {heroLeft ? (
        <main className="flex-1 relative bg-white">
          <div
            aria-hidden="true"
            className="hidden lg:block absolute inset-x-0 top-0 h-[268px] bg-gradient-to-br from-emerald-950 via-emerald-900 to-green-800 pointer-events-none"
          />
          <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 relative z-10">
            <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 lg:gap-8 items-start">
              <div className="lg:col-span-7 min-w-0">
                <div className="-mx-4 px-4 sm:-mx-6 sm:px-6 lg:mx-0 lg:px-0 py-7 lg:pt-7 lg:pb-4 lg:h-[268px] flex flex-col justify-start bg-gradient-to-br from-emerald-950 via-emerald-900 to-green-800 lg:bg-none text-white">
                  {heroLeft}
                </div>
                <div className="py-4 lg:py-5">{children}</div>
              </div>

              <div className="lg:col-span-5 pb-6 lg:pb-4 lg:pt-4">
                <SupportContactCard />
              </div>
            </div>
          </div>
        </main>
      ) : (
        <main className="flex-1">{children}</main>
      )}

      <footer className="shrink-0 bg-slate-900 text-slate-300 border-t border-slate-800">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-4">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-3 border-b border-slate-800">
            <div>
              <a
                href="mailto:contact@syscodi.org"
                className="inline-flex items-center gap-2 text-white hover:text-emerald-300 font-bold text-sm transition-colors"
              >
                <Mail className="w-4 h-4 text-emerald-400 shrink-0" />
                <span>contact@syscodi.org</span>
              </a>
              <p className="text-xs text-slate-400 mt-0.5">
                Transformer les données du terrain en leviers d&apos;action et de décision.
              </p>
            </div>
            <nav aria-label="Navigation pied de page" className="flex flex-wrap items-center gap-5 text-sm">
              <Link href="/" className="hover:text-emerald-300 transition-colors">
                Accueil
              </Link>
              <button
                type="button"
                onClick={handleLogin}
                className="hover:text-emerald-300 transition-colors text-left"
              >
                Accès espace sécurisé
              </button>
            </nav>
          </div>
          <div className="pt-2.5 text-xs text-slate-400 flex flex-col sm:flex-row items-center justify-between gap-2">
            <p>
              {branding.appCopyright && branding.appCopyright !== DEFAULT_APP_BRANDING.appCopyright
                ? branding.appCopyright
                : "© 2024 SYSCoDi - Système de Contrôle et de Digitalisation - Soutenu activement par Lieutenant-Colonel Elhadji Malick JOHN et Lieutenant-Colonel Daniel MANGA."}
            </p>
            {branding.appContactInfo ? (
              <p className="text-slate-300">{branding.appContactInfo}</p>
            ) : null}
          </div>
        </div>
      </footer>
    </div>
  );
}
