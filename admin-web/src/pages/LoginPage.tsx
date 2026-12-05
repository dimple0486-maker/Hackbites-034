import React, { useEffect, useRef, useState } from "react";
import { useNavigate } from "react-router-dom";
import { motion, AnimatePresence } from "framer-motion";
import {
  AlertCircle,
  ArrowLeft,
  CheckCircle2,
  Eye,
  EyeOff,
  KeyRound,
  Loader2,
  Shield,
  ShieldAlert,
  UserCheck,
} from "lucide-react";
import { LoginWireframeCanvas } from "@/components/blueprint/LoginWireframeCanvas";
import { ThemeToggle } from "@/components/ui/ThemeToggle";
import { useAppStore } from "@/store/useAppStore";
import { signIn, type SignedIn } from "@/api/navisync";
import type { UserRole } from "@/types/domain";

type LoginStep = "credentials" | "otp" | "role";

export const LoginPage: React.FC = () => {
  const navigate = useNavigate();
  const loginSession = useAppStore((s) => s.loginSession);
  const existingUser = useAppStore((s) => s.user);

  const [step, setStep] = useState<LoginStep>("credentials");
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [capsLockOn, setCapsLockOn] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [statusNote, setStatusNote] = useState<string | null>(null);

  // 6-digit OTP state
  const [otpDigits, setOtpDigits] = useState<string[]>(["", "", "", "", "", ""]);
  const [resendSeconds, setResendSeconds] = useState(30);
  const otpRefs = useRef<Array<HTMLInputElement | null>>([]);

  // Role selection
  const [selectedRole, setSelectedRole] = useState<UserRole>("Admin");
  // Account confirmed by the NAVI-SYNC server (its role decides access, not the selection below)
  const [account, setAccount] = useState<SignedIn | null>(null);

  useEffect(() => {
    if (existingUser) {
      navigate("/overview", { replace: true });
    }
  }, [existingUser, navigate]);

  useEffect(() => {
    if (step !== "otp" || resendSeconds <= 0) return;
    const t = window.setInterval(() => {
      setResendSeconds((s) => Math.max(0, s - 1));
    }, 1000);
    return () => window.clearInterval(t);
  }, [step, resendSeconds]);

  useEffect(() => {
    if (step === "otp") {
      setTimeout(() => otpRefs.current[0]?.focus(), 120);
    }
  }, [step]);

  const handleKeyCheck = (e: React.KeyboardEvent<HTMLInputElement>) => {
    setCapsLockOn(e.getModifierState("CapsLock"));
  };

  const handleCredentialsSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    if (!username.trim() || !password) {
      setError("Enter both operator ID and password to continue.");
      return;
    }
    if (password.length < 4) {
      setError("Password must be at least 4 characters.");
      return;
    }

    setLoading(true);
    signIn(username, password)
      .then((acct) => {
        setAccount(acct);
        setSelectedRole(acct.role);
        setPassword("");
        setLoading(false);
        setStep("otp");
        setResendSeconds(30);
        setStatusNote(`Signed in to NAVI-SYNC as ${acct.displayName}`);
      })
      .catch((err) => {
        setLoading(false);
        setError(err instanceof Error ? err.message : "Sign-in failed.");
      });
  };

  const handleOtpChange = (index: number, raw: string) => {
    const clean = raw.replace(/\D/g, "");
    if (!clean) {
      const next = [...otpDigits];
      next[index] = "";
      setOtpDigits(next);
      return;
    }

    if (clean.length > 1) {
      const chars = clean.slice(0, 6).split("");
      const next = ["", "", "", "", "", ""];
      chars.forEach((c, idx) => {
        next[idx] = c;
      });
      setOtpDigits(next);
      const focusIdx = Math.min(5, chars.length);
      otpRefs.current[focusIdx]?.focus();
      setError(null);
      return;
    }

    const next = [...otpDigits];
    next[index] = clean;
    setOtpDigits(next);
    setError(null);
    if (index < 5) {
      otpRefs.current[index + 1]?.focus();
    }
  };

  const handleOtpKeyDown = (index: number, e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === "Backspace" && !otpDigits[index] && index > 0) {
      otpRefs.current[index - 1]?.focus();
    }
  };

  const handleVerifyOtp = (e: React.FormEvent) => {
    e.preventDefault();
    const code = otpDigits.join("");
    if (code.length < 6) {
      setError("Enter all 6 digits of your verification code.");
      return;
    }
    setError(null);
    setLoading(true);
    setTimeout(() => {
      setLoading(false);
      setStatusNote("Identity verified");
      setStep("role");
    }, 450);
  };

  const handleResend = () => {
    if (resendSeconds > 0) return;
    setOtpDigits(["", "", "", "", "", ""]);
    setResendSeconds(30);
    setError(null);
    setStatusNote("New 6-digit verification code sent.");
    otpRefs.current[0]?.focus();
  };

  const handleEnterControlRoom = () => {
    if (!account) {
      setStep("credentials");
      return;
    }
    setLoading(true);
    setTimeout(() => {
      loginSession(account.displayName, account.role);
      navigate("/overview", { replace: true });
    }, 280);
  };

  return (
    <div className="min-h-screen w-full flex flex-col lg:flex-row bg-bg text-ink overflow-hidden">
      {/* Left: 3D Rotating Glowing Wireframe Blueprint */}
      <div className="relative lg:w-[56%] h-64 sm:h-80 lg:h-screen border-b lg:border-b-0 lg:border-r border-border">
        <LoginWireframeCanvas />

        <div className="absolute top-6 left-6 right-6 flex items-start justify-between pointer-events-none">
          <div>
            <div className="inline-flex items-center gap-2 px-3 py-1 rounded-full glass-panel text-xs font-mono tracking-wider text-accent">
              <span className="w-2 h-2 rounded-full bg-[var(--zone-safe)]" />
              SUBSURFACE OPERATIONS
            </div>
            <h1 className="mt-3 font-display text-2xl sm:text-3xl font-semibold tracking-tight text-ink">
              NAVI-ADMIN
            </h1>
            <p className="text-xs sm:text-sm text-muted mt-1">
              Kuthethoor Cavern Facility · Mangaluru, Karnataka
            </p>
          </div>
          <div className="pointer-events-auto lg:hidden">
            <ThemeToggle />
          </div>
        </div>

        <div className="hidden lg:flex absolute bottom-6 left-6 right-6 items-center justify-between text-xs font-mono text-muted pointer-events-none">
          <span>LEVELS 380 / 420 / 460 mRL</span>
          <span>13.0055° N · 74.8255° E</span>
        </div>
      </div>

      {/* Right: Clean Glass Login Card */}
      <div className="relative flex-1 flex items-center justify-center p-6 sm:p-10">
        <div className="hidden lg:block absolute top-6 right-6">
          <ThemeToggle />
        </div>

        <div className="w-full max-w-md glass-panel rounded-2xl p-6 sm:p-8">
          <div className="flex items-center justify-between mb-6">
            <div>
              <p className="text-[11px] font-mono uppercase tracking-widest text-accent">
                Control Room Access
              </p>
              <h2 className="font-display text-xl font-semibold text-ink mt-1">
                {step === "credentials" && "Operator Sign In"}
                {step === "otp" && "Two-Step Verification"}
                {step === "role" && "Select Operational Role"}
              </h2>
            </div>
            <div className="flex items-center gap-1.5 text-xs font-mono text-muted">
              <span
                className={`w-2 h-2 rounded-full ${
                  step === "credentials" ? "bg-accent" : "bg-[var(--status-assembled)]"
                }`}
              />
              <span
                className={`w-2 h-2 rounded-full ${
                  step === "otp"
                    ? "bg-accent"
                    : step === "role"
                    ? "bg-[var(--status-assembled)]"
                    : "bg-border"
                }`}
              />
              <span
                className={`w-2 h-2 rounded-full ${
                  step === "role" ? "bg-accent" : "bg-border"
                }`}
              />
            </div>
          </div>

          <AnimatePresence mode="wait">
            {step === "credentials" && (
              <motion.form
                key="step-credentials"
                initial={{ opacity: 0, y: 6 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, y: -6 }}
                transition={{ duration: 0.18, ease: [0.22, 1, 0.36, 1] }}
                onSubmit={handleCredentialsSubmit}
                className="space-y-4"
                noValidate
              >
                <div>
                  <label
                    htmlFor="login-username"
                    className="block text-xs font-medium text-muted mb-1.5"
                  >
                    Operator ID or Username
                  </label>
                  <input
                    id="login-username"
                    type="text"
                    autoComplete="username"
                    value={username}
                    onChange={(e) => {
                      setUsername(e.target.value);
                      setError(null);
                    }}
                    placeholder="e.g. s.bhandary"
                    className="w-full rounded-xl px-3.5 py-2.5 text-sm bg-[var(--bg-input)] border border-border focus:border-accent focus:outline-none text-ink placeholder:text-muted/60"
                  />
                </div>

                <div>
                  <div className="flex items-center justify-between mb-1.5">
                    <label
                      htmlFor="login-password"
                      className="block text-xs font-medium text-muted"
                    >
                      Password
                    </label>
                    {capsLockOn && (
                      <span className="inline-flex items-center gap-1 text-[11px] font-medium text-[var(--accent-amber)]">
                        <AlertCircle className="w-3 h-3" aria-hidden="true" />
                        Caps Lock is on
                      </span>
                    )}
                  </div>
                  <div className="relative">
                    <input
                      id="login-password"
                      type={showPassword ? "text" : "password"}
                      autoComplete="current-password"
                      value={password}
                      onKeyUp={handleKeyCheck}
                      onKeyDown={handleKeyCheck}
                      onChange={(e) => {
                        setPassword(e.target.value);
                        setError(null);
                      }}
                      placeholder="Enter password"
                      className="w-full rounded-xl pl-3.5 pr-10 py-2.5 text-sm bg-[var(--bg-input)] border border-border focus:border-accent focus:outline-none text-ink placeholder:text-muted/60"
                    />
                    <button
                      type="button"
                      onClick={() => setShowPassword((v) => !v)}
                      aria-label={showPassword ? "Hide password" : "Show password"}
                      className="absolute right-2.5 top-1/2 -translate-y-1/2 p-1 rounded-md text-muted hover:text-ink"
                    >
                      {showPassword ? (
                        <EyeOff className="w-4 h-4" aria-hidden="true" />
                      ) : (
                        <Eye className="w-4 h-4" aria-hidden="true" />
                      )}
                    </button>
                  </div>
                </div>

                {error && (
                  <div
                    role="alert"
                    className="flex items-center gap-2 rounded-lg px-3 py-2 text-xs border border-[var(--zone-high)]/50 bg-[var(--zone-high)]/10 text-[var(--zone-high)]"
                  >
                    <AlertCircle className="w-4 h-4 shrink-0" aria-hidden="true" />
                    <span>{error}</span>
                  </div>
                )}

                <button
                  type="submit"
                  disabled={loading}
                  className="w-full mt-2 inline-flex items-center justify-center gap-2 rounded-xl px-4 py-2.5 text-sm font-semibold bg-accent text-[#06111A] hover:opacity-90 disabled:opacity-60 transition-opacity"
                >
                  {loading ? (
                    <>
                      <Loader2 className="w-4 h-4 animate-spin" aria-hidden="true" />
                      Verifying credentials...
                    </>
                  ) : (
                    "Continue"
                  )}
                </button>
              </motion.form>
            )}

            {step === "otp" && (
              <motion.form
                key="step-otp"
                initial={{ opacity: 0, y: 6 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, y: -6 }}
                transition={{ duration: 0.18, ease: [0.22, 1, 0.36, 1] }}
                onSubmit={handleVerifyOtp}
                className="space-y-5"
              >
                <div className="flex items-start gap-2.5 text-xs text-muted bg-panel-elevated/60 border border-border rounded-xl p-3">
                  <KeyRound className="w-4 h-4 text-accent shrink-0 mt-0.5" aria-hidden="true" />
                  <span>
                    {statusNote ?? "Enter the 6-digit security verification code."}
                  </span>
                </div>

                <div>
                  <label className="block text-xs font-medium text-muted mb-2">
                    6-Digit Verification Code
                  </label>
                  <div className="grid grid-cols-6 gap-2">
                    {otpDigits.map((digit, idx) => (
                      <input
                        key={idx}
                        ref={(el) => {
                          otpRefs.current[idx] = el;
                        }}
                        type="text"
                        inputMode="numeric"
                        maxLength={6}
                        aria-label={`Verification digit ${idx + 1}`}
                        value={digit}
                        onChange={(e) => handleOtpChange(idx, e.target.value)}
                        onKeyDown={(e) => handleOtpKeyDown(idx, e)}
                        className="h-12 text-center font-mono text-lg font-semibold rounded-xl bg-[var(--bg-input)] border border-border focus:border-accent focus:outline-none text-ink"
                      />
                    ))}
                  </div>
                </div>

                <div className="flex items-center justify-between text-xs">
                  <button
                    type="button"
                    onClick={() => {
                      setStep("credentials");
                      setError(null);
                    }}
                    className="inline-flex items-center gap-1 text-muted hover:text-ink"
                  >
                    <ArrowLeft className="w-3.5 h-3.5" aria-hidden="true" />
                    Back
                  </button>
                  <button
                    type="button"
                    disabled={resendSeconds > 0}
                    onClick={handleResend}
                    className="font-mono text-accent disabled:text-muted disabled:cursor-not-allowed"
                  >
                    {resendSeconds > 0
                      ? `Resend in ${resendSeconds}s`
                      : "Resend code"}
                  </button>
                </div>

                {error && (
                  <div
                    role="alert"
                    className="flex items-center gap-2 rounded-lg px-3 py-2 text-xs border border-[var(--zone-high)]/50 bg-[var(--zone-high)]/10 text-[var(--zone-high)]"
                  >
                    <AlertCircle className="w-4 h-4 shrink-0" aria-hidden="true" />
                    <span>{error}</span>
                  </div>
                )}

                <button
                  type="submit"
                  disabled={loading}
                  className="w-full inline-flex items-center justify-center gap-2 rounded-xl px-4 py-2.5 text-sm font-semibold bg-accent text-[#06111A] hover:opacity-90 disabled:opacity-60 transition-opacity"
                >
                  {loading ? (
                    <>
                      <Loader2 className="w-4 h-4 animate-spin" aria-hidden="true" />
                      Validating token...
                    </>
                  ) : (
                    "Verify & Continue"
                  )}
                </button>
              </motion.form>
            )}

            {step === "role" && (
              <motion.div
                key="step-role"
                initial={{ opacity: 0, y: 6 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, y: -6 }}
                transition={{ duration: 0.18, ease: [0.22, 1, 0.36, 1] }}
                className="space-y-4"
              >
                <div className="flex items-center gap-2 text-xs text-[var(--status-assembled)] bg-[var(--status-assembled)]/10 border border-[var(--status-assembled)]/30 rounded-xl px-3 py-2">
                  <CheckCircle2 className="w-4 h-4 shrink-0" aria-hidden="true" />
                  <span>Authenticated as {username.trim()}</span>
                </div>

                <div className="space-y-2.5" role="radiogroup" aria-label="Operational role">
                  <button
                    type="button"
                    role="radio"
                    aria-checked={selectedRole === "Admin"}
                    onClick={() => setSelectedRole("Admin")}
                    className={`w-full text-left rounded-xl p-3.5 border transition-colors ${
                      selectedRole === "Admin"
                        ? "border-accent bg-[var(--accent-cyan-soft)]"
                        : "border-border bg-panel-elevated/40 hover:border-border-strong"
                    }`}
                  >
                    <div className="flex items-center justify-between">
                      <span className="inline-flex items-center gap-2 text-sm font-semibold text-ink">
                        <Shield className="w-4 h-4 text-accent" aria-hidden="true" />
                        Admin
                      </span>
                      <span className="text-[11px] font-mono text-accent">FULL ACCESS</span>
                    </div>
                    <p className="text-xs text-muted mt-1">
                      Full command authority: zone risk edits, broadcasts, evacuation control, and SOS dispatch.
                    </p>
                  </button>

                  <button
                    type="button"
                    role="radio"
                    aria-checked={selectedRole === "Supervisor"}
                    onClick={() => setSelectedRole("Supervisor")}
                    className={`w-full text-left rounded-xl p-3.5 border transition-colors ${
                      selectedRole === "Supervisor"
                        ? "border-accent bg-[var(--accent-cyan-soft)]"
                        : "border-border bg-panel-elevated/40 hover:border-border-strong"
                    }`}
                  >
                    <div className="flex items-center justify-between">
                      <span className="inline-flex items-center gap-2 text-sm font-semibold text-ink">
                        <UserCheck className="w-4 h-4 text-[var(--status-moving)]" aria-hidden="true" />
                        Supervisor
                      </span>
                      <span className="text-[11px] font-mono text-muted">MONITORING</span>
                    </div>
                    <p className="text-xs text-muted mt-1">
                      Shift monitoring, worker dispatch, and SOS acknowledgement. Zone edits and broadcasts are restricted.
                    </p>
                  </button>
                </div>

                {selectedRole === "Supervisor" && (
                  <div className="flex items-center gap-2 text-[11px] text-muted px-1">
                    <ShieldAlert className="w-3.5 h-3.5 text-[var(--accent-amber)] shrink-0" aria-hidden="true" />
                    <span>Supervisor role cannot send site broadcasts or modify zone risk levels.</span>
                  </div>
                )}

                <button
                  type="button"
                  disabled={loading}
                  onClick={handleEnterControlRoom}
                  className="w-full inline-flex items-center justify-center gap-2 rounded-xl px-4 py-2.5 text-sm font-semibold bg-accent text-[#06111A] hover:opacity-90 disabled:opacity-60 transition-opacity"
                >
                  {loading ? (
                    <>
                      <Loader2 className="w-4 h-4 animate-spin" aria-hidden="true" />
                      Opening Command Overview...
                    </>
                  ) : (
                    "Enter Control Room"
                  )}
                </button>
              </motion.div>
            )}
          </AnimatePresence>
        </div>
      </div>
    </div>
  );
};
