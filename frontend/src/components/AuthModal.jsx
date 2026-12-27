import React, { useState } from "react";
import { api } from "../api.js";

const CITIES = ["Bengaluru", "Mumbai", "Delhi", "Hyderabad", "Pune", "Chennai"];
const DIETS = ["veg", "jain", "eggetarian", "nonveg"];
const ALLERGENS = ["peanut", "dairy", "gluten", "soy", "egg", "shellfish", "tree_nut"];

export default function AuthModal({ initialMode = "quick", profile, token, onAuthenticated, onClose }) {
  const [tab, setTab] = useState(profile ? "profile" : initialMode);
  const [name, setName] = useState(profile?.name || "Foodie");
  const [email, setEmail] = useState(profile?.email || "");
  const [password, setPassword] = useState("");
  const [city, setCity] = useState(profile?.city || "Bengaluru");
  const [address, setAddress] = useState(profile?.address || "");
  const [diet, setDiet] = useState(profile?.diet || "veg");
  const [allergens, setAllergens] = useState(profile?.allergens || ["peanut"]);
  const [budget, setBudget] = useState(profile?.budget ?? 500);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  const toggleAllergen = a => {
    setAllergens(prev =>
      prev.includes(a) ? prev.filter(x => x !== a) : [...prev, a]
    );
  };

  async function handleSubmit(e) {
    e.preventDefault();
    setError("");
    setBusy(true);
    try {
      let res;
      if (tab === "quick") {
        res = await api.evalToken({
          name: name || "Demo Foodie",
          city,
          address: address || undefined,
          diet,
          allergens,
          budget: Number(budget) || 500
        });
      } else if (tab === "signup") {
        res = await api.signup({
          name,
          email,
          password,
          city,
          address: address || undefined,
          diet,
          allergens,
          budget: Number(budget) || 500
        });
      } else if (tab === "login") {
        res = await api.login({ email, password });
      } else if (tab === "profile") {
        res = await api.updateProfile(token, {
          name,
          city,
          address: address || undefined,
          diet,
          allergens,
          budget: Number(budget) || 500
        });
      }
      onAuthenticated(res.token, res.profile);
    } catch (err) {
      setError(err.message || "Something went wrong.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="modal-backdrop">
      <div className="modal-card">
        <div className="modal-header">
          <div>
            <h2>{profile ? "Your Profile & Guardrails" : "Welcome to Twiggy Genie"}</h2>
            <p className="muted">
              Your diet, allergens, address, and budget are enforced in code on every MCP call.
            </p>
          </div>
          {onClose && (
            <button type="button" className="icon-btn" onClick={onClose}>✕</button>
          )}
        </div>

        <div className="modal-tabs">
          {!profile && (
            <>
              <button type="button" className={tab === "quick" ? "active" : ""} onClick={() => setTab("quick")}>
                Quick Start
              </button>
              <button type="button" className={tab === "signup" ? "active" : ""} onClick={() => setTab("signup")}>
                Sign Up
              </button>
              <button type="button" className={tab === "login" ? "active" : ""} onClick={() => setTab("login")}>
                Log In
              </button>
            </>
          )}
          {profile && (
            <button type="button" className="active">Profile Settings</button>
          )}
        </div>

        <form onSubmit={handleSubmit} className="modal-form">
          {(tab === "signup" || tab === "login") && (
            <label>
              Email
              <input type="email" required value={email} onChange={e => setEmail(e.target.value)} placeholder="you@example.com" />
            </label>
          )}

          {(tab === "signup" || tab === "login") && (
            <label>
              Password
              <input type="password" required minLength={tab === "signup" ? 6 : 1} value={password} onChange={e => setPassword(e.target.value)} placeholder="Min 6 characters" />
            </label>
          )}

          {tab !== "login" && (
            <>
              <div className="form-row">
                <label>
                  Name
                  <input value={name} onChange={e => setName(e.target.value)} placeholder="Your name" />
                </label>
                <label>
                  City
                  <select value={city} onChange={e => setCity(e.target.value)}>
                    {CITIES.map(c => <option key={c} value={c}>{c}</option>)}
                  </select>
                </label>
              </div>

              <label>
                Delivery Address
                <input value={address} onChange={e => setAddress(e.target.value)} placeholder="Optional — defaults to city center" />
              </label>

              <div className="form-row">
                <label>
                  Diet
                  <select value={diet} onChange={e => setDiet(e.target.value)}>
                    {DIETS.map(d => <option key={d} value={d}>{d}</option>)}
                  </select>
                </label>
                <label>
                  Default Budget (₹)
                  <input type="number" min={50} max={50000} value={budget} onChange={e => setBudget(e.target.value)} />
                </label>
              </div>

              <div className="field-group">
                <span className="field-label">Allergens (hard-blocked in code)</span>
                <div className="chip-grid">
                  {ALLERGENS.map(a => (
                    <button
                      type="button"
                      key={a}
                      className={`allergen-chip ${allergens.includes(a) ? "selected" : ""}`}
                      onClick={() => toggleAllergen(a)}
                    >
                      {a.replace("_", " ")}
                    </button>
                  ))}
                </div>
              </div>
            </>
          )}

          {error && <div className="form-error">{error}</div>}

          <button type="submit" className="btn-primary" disabled={busy}>
            {busy
              ? "Please wait..."
              : tab === "quick"
                ? "Start Ordering with Genie"
                : tab === "signup"
                  ? "Create Account"
                  : tab === "login"
                    ? "Sign In"
                    : "Save Profile"}
          </button>
        </form>
      </div>
    </div>
  );
}
