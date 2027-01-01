import { useEffect, useRef, useState } from "react";
import { Link, NavLink, useLocation } from "react-router-dom";
import NavIcon from "./NavIcon.jsx";
import { useAuth } from "../lib/authContext.js";
import { isAdmin } from "../lib/auth.js";
import { profileLabel } from "../lib/profile.js";
import { setTheme, useTheme } from "../lib/theme.js";
import { useChatSessions } from "../lib/chatSessionsContext.js";
import { MODES } from "../lib/learning.js";

const RAIL_KEY = "fahem.nav.rail";

function storedRail() {
  try {
    return localStorage.getItem(RAIL_KEY) === "1";
  } catch {
    return false;
  }
}

/**
 * The app's one sidebar: where a student is, where they can go, and who they
 * are signed in as.
 *
 * Structure after 21st.dev's "Sidebar" (wensity): an icon per destination, a
 * button that folds the column to an icon rail (remembered in this browser;
 * wide screens only - on a phone the whole sidebar is a drawer), and the
 * account as one row that opens its own small menu.
 *
 * Only real destinations. Fahem has chapters and a freeform chat; it has no
 * leaderboard, shop, wallet or live sessions, so there are no items for them.
 * A nav entry that leads nowhere is worse than one that is missing: it makes
 * the product feel broken rather than small.
 */
export default function AppSidebar({ onNavigate }) {
  const { user } = useAuth();
  const [rail, setRail] = useState(storedRail);

  // The chat's two modes, each its own entry: highlighted while the chat is
  // open in it (the chat publishes its mode through the sessions context).
  const { chatMode } = useChatSessions();
  const { pathname } = useLocation();
  const modes = chatMode.guided ? ["full", "guided"] : [];

  const toggleRail = () => {
    const next = !rail;
    setRail(next);
    try {
      localStorage.setItem(RAIL_KEY, next ? "1" : "0");
    } catch {
      // Blocked storage: the choice still applies until the next reload.
    }
  };

  // A plain function returning JSX, not a component defined in render: that
  // would be a new type each time and remount the links.
  const item = (to, icon, label, props) => (
    <NavLink
      to={to}
      className={({ isActive }) => `appnav-link${isActive ? " appnav-link-on" : ""}`}
      title={rail ? label : undefined}
      onClick={onNavigate}
      {...props}
    >
      <NavIcon name={icon} />
      <span className="appnav-label">{label}</span>
    </NavLink>
  );

  return (
    <aside
      className={`appnav${rail ? " is-rail" : ""}`}
      aria-label="Navigation principale"
    >
      <div className="appnav-top">
        <Link to="/" className="appnav-brand" onClick={onNavigate}>
          <span className="brand-mark" aria-hidden="true">
            ←
          </span>
          <span className="appnav-label">Fahem</span>
        </Link>
        <button
          type="button"
          className="appnav-fold"
          aria-label={rail ? "Déplier le menu" : "Replier le menu"}
          title={rail ? "Déplier le menu" : "Replier le menu"}
          aria-expanded={!rail}
          onClick={toggleRail}
        >
          <NavIcon name="panel" />
        </button>
      </div>

      <nav className="appnav-nav" aria-label="Sections">
        <ul className="appnav-list">
          {/* `end`, so "Accueil" is only current on / and not on every route
              beneath it. */}
          <li>{item("/", "home", "Accueil", { end: true })}</li>
          {/* A chapter's own page (/chapitre/:id) is part of this section. */}
          <li>
            {item("/chapitres", "chapters", "Chapitres", {
              className: `appnav-link${pathname.startsWith("/chapitre") ? " appnav-link-on" : ""}`,
            })}
          </li>
          <li>
            {item("/chat", "chat", "Poser une question")}
            {modes.length > 0 && (
              <ul className="appnav-sublist" aria-label="Modes de réponse">
                {modes.map((mode) => {
                  const on = pathname === "/chat" && chatMode.current === mode;
                  return (
                    <li key={mode}>
                      <Link
                        to="/chat"
                        state={{ mode }}
                        className={`appnav-sublink${on ? " is-on" : ""}`}
                        aria-current={on ? "true" : undefined}
                        title={MODES[mode].title}
                        onClick={onNavigate}
                      >
                        {MODES[mode].label}
                      </Link>
                    </li>
                  );
                })}
              </ul>
            )}
          </li>
          <li>{item("/progression", "progress", "Ma progression")}</li>
          {/* Phase 7. Not rendered at all for a student - absent from the DOM,
              not disabled - so there is nothing to find, inspect or re-enable.
              It is still only a convenience: the route and the server both
              refuse a non-admin independently of whether this link exists. */}
          {isAdmin(user) && <li>{item("/admin", "admin", "Administration")}</li>}
        </ul>
      </nav>

      <Account onNavigate={onNavigate} />
    </aside>
  );
}

/** Who is signed in, as one row; it opens class, theme and sign-out above it. */
function Account({ onNavigate }) {
  const { user, logout, editProfile } = useAuth();
  const theme = useTheme();
  const [open, setOpen] = useState(false);
  const root = useRef(null);
  const trigger = useRef(null);

  useEffect(() => {
    if (!open) return undefined;
    const onDown = (e) => !root.current?.contains(e.target) && setOpen(false);
    document.addEventListener("pointerdown", onDown);
    return () => document.removeEventListener("pointerdown", onDown);
  }, [open]);

  const profile = profileLabel(user);
  const label = user?.display_name || user?.email || "Compte";
  const detail = profile || (isAdmin(user) ? "Administrateur" : user?.email);

  return (
    <div
      className="appnav-account"
      ref={root}
      onKeyDown={(e) => {
        if (e.key !== "Escape" || !open) return;
        // Closes this menu only, not the phone drawer around it.
        e.stopPropagation();
        setOpen(false);
        trigger.current?.focus();
      }}
      onBlur={(e) => {
        if (e.relatedTarget && !root.current?.contains(e.relatedTarget)) setOpen(false);
      }}
    >
      {open && (
        <div
          id="account-menu"
          className="account-menu"
          role="group"
          aria-label="Compte"
        >
          <p className="account-menu-mail">
            {user?.email}
            {profile && <span>{profile}</span>}
          </p>
          {/* An admin without a profile has no class to change. */}
          {profile && (
            <button
              type="button"
              className="account-menu-item"
              onClick={() => {
                onNavigate?.();
                editProfile();
              }}
            >
              <NavIcon name="class" />
              Changer de classe
            </button>
          )}
          <button
            type="button"
            className="account-menu-item"
            onClick={() => setTheme(theme === "dark" ? "light" : "dark")}
          >
            <NavIcon name={theme === "dark" ? "sun" : "moon"} />
            {theme === "dark" ? "Thème clair" : "Thème sombre"}
          </button>
          <button
            type="button"
            className="account-menu-item account-menu-out"
            onClick={logout}
          >
            <NavIcon name="logout" />
            Déconnexion
          </button>
        </div>
      )}
      <button
        ref={trigger}
        type="button"
        className="account"
        aria-expanded={open}
        aria-controls={open ? "account-menu" : undefined}
        title={label}
        onClick={() => setOpen((v) => !v)}
      >
        <span className="account-avatar" aria-hidden="true">
          {label.trim().charAt(0).toUpperCase() || "?"}
        </span>
        <span className="account-id appnav-label">
          <span className="account-name">{label}</span>
          {detail && detail !== label && (
            <span className="account-detail">{detail}</span>
          )}
        </span>
        <NavIcon name="updown" />
      </button>
    </div>
  );
}
