import { useCallback, useEffect, useRef, useState } from "react";

const MOVING_THRESHOLD_KMH = 2;
const REPEAT_ALERT_MS = 4500;

type MotionState = "moving" | "halt";

export default function App() {
  const [isTracking, setIsTracking] = useState(false);
  const [speedLimit, setSpeedLimit] = useState(60);
  const [currentSpeed, setCurrentSpeed] = useState(0);
  const [motionState, setMotionState] = useState<MotionState>("halt");
  const [statusMessage, setStatusMessage] = useState("Ready to start");
  const [voiceName, setVoiceName] = useState("loading…");
  const [queueCount, setQueueCount] = useState(0);
  const [speaking, setSpeaking] = useState(false);

  const watchIdRef = useRef<number | null>(null);
  const repeatTimerRef = useRef<number | null>(null);
  const wasAboveLimitRef = useRef(false);
  const motionStateRef = useRef<MotionState>("halt");
  const wakeLockRef = useRef<WakeLockSentinel | null>(null);
  const speedLimitRef = useRef(speedLimit);
  const currentSpeedRef = useRef(0);
  const isTrackingRef = useRef(false);

  // Speech queue refs
  const speechQueueRef = useRef<string[]>([]);
  const isSpeakingRef = useRef(false);
  const selectedVoiceRef = useRef<SpeechSynthesisVoice | null>(null);

  useEffect(() => { speedLimitRef.current = speedLimit; }, [speedLimit]);

  // ── Speech queue (no overlapping) ──────────────────────────
  const updateQueueUI = useCallback(() => {
    setQueueCount(speechQueueRef.current.length);
    setSpeaking(isSpeakingRef.current);
  }, []);

  const processQueue = useCallback(() => {
    if (!("speechSynthesis" in window)) return;
    if (isSpeakingRef.current) return;
    if (speechQueueRef.current.length === 0) { updateQueueUI(); return; }

    const message = speechQueueRef.current.shift()!;
    const utterance = new SpeechSynthesisUtterance(message);
    if (selectedVoiceRef.current) utterance.voice = selectedVoiceRef.current;
    utterance.pitch = 1.08;

    isSpeakingRef.current = true;
    updateQueueUI();

    utterance.onend = () => {
      isSpeakingRef.current = false;
      processQueue();
    };
    utterance.onerror = () => {
      isSpeakingRef.current = false;
      processQueue();
    };

    window.speechSynthesis.speak(utterance);
  }, [updateQueueUI]);

  const speak = useCallback((message: string) => {
    if (!("speechSynthesis" in window)) return;
    speechQueueRef.current.push(message);
    updateQueueUI();
    processQueue();
  }, [processQueue, updateQueueUI]);

  const clearSpeechQueue = useCallback(() => {
    speechQueueRef.current = [];
    isSpeakingRef.current = false;
    if ("speechSynthesis" in window) window.speechSynthesis.cancel();
    updateQueueUI();
  }, [updateQueueUI]);

  // ── Voice init ─────────────────────────────────────────────
  useEffect(() => {
    function pickVoice() {
      if (!("speechSynthesis" in window)) return;
      const voices = window.speechSynthesis.getVoices();
      if (!voices.length) return;
      const keywords = ["female","woman","siri","google uk english female","aria","zira","jenny","susan"];
      let found = voices.find(v => keywords.some(k => v.name.toLowerCase().includes(k)))
        || voices.find(v => v.lang.toLowerCase().startsWith("en"))
        || voices[0];
      selectedVoiceRef.current = found;
      setVoiceName(found.name);
    }
    pickVoice();
    if ("speechSynthesis" in window) {
      window.speechSynthesis.onvoiceschanged = pickVoice;
    }
  }, []);

  // ── Alerts ─────────────────────────────────────────────────
  const stopRepeatingAlert = useCallback(() => {
    if (repeatTimerRef.current) clearInterval(repeatTimerRef.current);
    repeatTimerRef.current = null;
  }, []);

  const startRepeatingAlert = useCallback(() => {
    stopRepeatingAlert();
    repeatTimerRef.current = window.setInterval(() => {
      if (currentSpeedRef.current > speedLimitRef.current) {
        speak("Sir, you are above " + Math.round(currentSpeedRef.current) + " speed");
      }
    }, REPEAT_ALERT_MS);
  }, [speak, stopRepeatingAlert]);

  // ── Wake lock ──────────────────────────────────────────────
  const requestWakeLock = useCallback(async () => {
    try { wakeLockRef.current = await navigator.wakeLock.request("screen"); }
    catch { setStatusMessage("Keep screen on for best results."); }
  }, []);

  const releaseWakeLock = useCallback(async () => {
    if (wakeLockRef.current) await wakeLockRef.current.release();
    wakeLockRef.current = null;
  }, []);

  // ── Position handler ───────────────────────────────────────
  const onPosition = useCallback((pos: GeolocationPosition) => {
    const speedKmh = Math.max(0, (pos.coords.speed ?? 0) * 3.6);
    currentSpeedRef.current = speedKmh;
    setCurrentSpeed(speedKmh);

    const moving = speedKmh > MOVING_THRESHOLD_KMH;
    const nextState: MotionState = moving ? "moving" : "halt";

    if (motionStateRef.current !== nextState) {
      motionStateRef.current = nextState;
      setMotionState(nextState);
      speak(nextState === "moving" ? "Vehicle moving" : "Vehicle is in halt");
    }

    if (speedKmh > speedLimitRef.current) {
      if (!wasAboveLimitRef.current) {
        wasAboveLimitRef.current = true;
        speak("Sir, you are above " + Math.round(speedKmh) + " speed");
        startRepeatingAlert();
      }
    } else {
      wasAboveLimitRef.current = false;
      stopRepeatingAlert();
    }
  }, [speak, startRepeatingAlert, stopRepeatingAlert]);

  // ── Start / Stop ───────────────────────────────────────────
  const startTracking = useCallback(() => {
    if (isTrackingRef.current) return;
    watchIdRef.current = navigator.geolocation.watchPosition(
      onPosition,
      (err) => setStatusMessage("GPS error: " + err.message),
      { enableHighAccuracy: true, maximumAge: 0 }
    );
    isTrackingRef.current = true;
    setIsTracking(true);
    setStatusMessage("Monitoring started");
    speak("Sajin Rides monitoring started");
    requestWakeLock();
  }, [onPosition, requestWakeLock, speak]);

  const stopTracking = useCallback(async () => {
    if (watchIdRef.current != null) navigator.geolocation.clearWatch(watchIdRef.current);
    watchIdRef.current = null;
    stopRepeatingAlert();
    clearSpeechQueue();
    isTrackingRef.current = false;
    setIsTracking(false);
    setCurrentSpeed(0);
    currentSpeedRef.current = 0;
    motionStateRef.current = "halt";
    setMotionState("halt");
    wasAboveLimitRef.current = false;
    setStatusMessage("Monitoring stopped");
    await releaseWakeLock();
  }, [clearSpeechQueue, releaseWakeLock, stopRepeatingAlert]);

  // ── Derived ────────────────────────────────────────────────
  const isOverLimit = currentSpeed > speedLimit;

  return (
    <main
      style={{
        minHeight: "100vh",
        background: "linear-gradient(to bottom, #030712, #000, #030712)",
        color: "#fff",
        display: "flex",
        alignItems: "center",
        justifyContent: "center",
        padding: 16,
        fontFamily: "-apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif",
      }}
    >
      <div style={{ width: "100%", maxWidth: 420, textAlign: "center" }}>
        {/* Header */}
        <h1
          style={{
            fontSize: "2rem",
            fontWeight: 800,
            background: "linear-gradient(90deg, #38bdf8, #67e8f9)",
            WebkitBackgroundClip: "text",
            WebkitTextFillColor: "transparent",
            marginBottom: 2,
          }}
        >
          Sajin Rides
        </h1>
        <p
          style={{
            fontSize: 10,
            color: "#64748b",
            textTransform: "uppercase",
            letterSpacing: 3,
            marginBottom: 32,
          }}
        >
          Speed Monitor
        </p>

        {/* Speedometer */}
        <div
          style={{
            position: "relative",
            width: 220,
            height: 220,
            margin: "0 auto 32px",
            borderRadius: "50%",
            border: `2px solid ${isOverLimit ? "#ef4444" : "#1e293b"}`,
            background: "rgba(0,0,0,0.5)",
            display: "flex",
            flexDirection: "column",
            alignItems: "center",
            justifyContent: "center",
            transition: "border-color 0.3s",
          }}
        >
          {isOverLimit && (
            <div
              style={{
                position: "absolute",
                inset: 0,
                borderRadius: "50%",
                border: "2px solid #ef4444",
                animation: "ping 1.2s cubic-bezier(0,0,0.2,1) infinite",
                opacity: 0.3,
              }}
            />
          )}
          <span
            style={{
              fontSize: "4.5rem",
              fontWeight: 900,
              lineHeight: 1,
              fontVariantNumeric: "tabular-nums",
              color: isOverLimit ? "#ef4444" : "#38bdf8",
              textShadow: isOverLimit
                ? "0 0 18px rgba(239,68,68,0.8)"
                : "0 0 10px rgba(56,189,248,0.7)",
              transition: "color 0.3s, text-shadow 0.3s",
            }}
          >
            {Math.round(currentSpeed)}
          </span>
          <span style={{ fontSize: "0.85rem", color: "#94a3b8", marginTop: -2 }}>
            km/h
          </span>
          <span
            style={{
              marginTop: 12,
              fontSize: 9,
              fontWeight: 700,
              textTransform: "uppercase",
              letterSpacing: 2,
              padding: "2px 12px",
              borderRadius: 999,
              background: motionState === "moving" ? "rgba(74,222,128,0.15)" : "rgba(51,65,85,0.4)",
              color: motionState === "moving" ? "#4ade80" : "#64748b",
              transition: "all 0.3s",
            }}
          >
            {motionState === "moving" ? "Moving" : "Halt"}
          </span>
        </div>

        {/* Speed limit input */}
        <label
          style={{
            display: "block",
            textAlign: "left",
            fontSize: 10,
            color: "#64748b",
            textTransform: "uppercase",
            letterSpacing: 2,
            marginBottom: 4,
          }}
        >
          Speed Limit (km/h)
        </label>
        <input
          type="number"
          value={speedLimit}
          onChange={(e) => {
            const v = parseInt(e.target.value, 10);
            if (!isNaN(v) && v > 0) setSpeedLimit(v);
          }}
          style={{
            width: "100%",
            background: "rgba(0,0,0,0.6)",
            border: "1px solid #1e293b",
            borderRadius: 10,
            padding: 12,
            color: "#fff",
            fontSize: "1.1rem",
            outline: "none",
            marginBottom: 24,
            boxSizing: "border-box",
          }}
        />

        {/* Buttons */}
        <div style={{ display: "flex", gap: 12, justifyContent: "center" }}>
          <button
            disabled={isTracking}
            onClick={startTracking}
            style={{
              flex: 1,
              borderRadius: 10,
              border: `1px solid ${isTracking ? "#334155" : "#38bdf8"}`,
              padding: "12px 16px",
              fontSize: "0.85rem",
              fontWeight: 600,
              cursor: isTracking ? "not-allowed" : "pointer",
              background: "transparent",
              color: isTracking ? "#475569" : "#7dd3fc",
              opacity: isTracking ? 0.5 : 1,
            }}
          >
            ▶ Start
          </button>
          <button
            disabled={!isTracking}
            onClick={stopTracking}
            style={{
              flex: 1,
              borderRadius: 10,
              border: `1px solid ${!isTracking ? "#334155" : "#ef4444"}`,
              padding: "12px 16px",
              fontSize: "0.85rem",
              fontWeight: 600,
              cursor: !isTracking ? "not-allowed" : "pointer",
              background: "transparent",
              color: !isTracking ? "#475569" : "#fca5a5",
              opacity: !isTracking ? 0.5 : 1,
            }}
          >
            ■ Stop
          </button>
        </div>

        {/* Status */}
        <p style={{ marginTop: 24, fontSize: "0.85rem", color: isTracking ? "#4ade80" : "#64748b" }}>
          {statusMessage}
        </p>
        <p style={{ marginTop: 4, fontSize: 9, color: "#334155" }}>
          Voice: {voiceName}
        </p>
        {(queueCount > 0 || speaking) && (
          <p style={{ marginTop: 8, fontSize: 9, color: "#334155" }}>
            🔊 {speaking && queueCount === 0 ? "Speaking…" : `Queue: ${queueCount} pending`}
          </p>
        )}
      </div>

      {/* Keyframe for ping animation */}
      <style>{`
        @keyframes ping {
          0% { transform: scale(1); opacity: 0.3; }
          75%, 100% { transform: scale(1.15); opacity: 0; }
        }
      `}</style>
    </main>
  );
}
