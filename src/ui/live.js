/*
 * Track B — Zero-dependency native WebRTC helper for Gemini Live (`gemini-live-1`).
 *
 * Implements docs/04 §5 requirements:
 * - Google STUN (`stun:stun.l.google.com:19302`)
 * - Wait for ICE gathering before sending `offer_sdp`
 * - Binary UTF-8 `ArrayBuffer` decoding on the `'events'` DataChannel
 * - Listen on both client-created (`ordered: true`) and `pc.ondatachannel`
 * - Hold-to-Speak mic track muting
 */

const textDecoder = new TextDecoder("utf-8");

export function decodeEventFrame(data) {
  try {
    let raw = "";
    if (typeof data === "string") {
      raw = data;
    } else if (data instanceof ArrayBuffer) {
      raw = textDecoder.decode(data);
    } else if (ArrayBuffer.isView(data)) {
      raw = textDecoder.decode(data);
    } else {
      return null;
    }
    return JSON.parse(raw);
  } catch {
    return null;
  }
}

export function waitForIceGathering(pc, timeoutMs = 4000) {
  if (pc.iceGatheringState === "complete") {
    return Promise.resolve();
  }
  return new Promise((resolve) => {
    const timer = setTimeout(() => {
      pc.removeEventListener("icegatheringstatechange", onState);
      resolve();
    }, timeoutMs);
    function onState() {
      if (pc.iceGatheringState === "complete") {
        clearTimeout(timer);
        pc.removeEventListener("icegatheringstatechange", onState);
        resolve();
      }
    }
    pc.addEventListener("icegatheringstatechange", onState);
  });
}

export async function connectLiveWebRTC({
  interactionId,
  authToken,
  stunUrl = "stun:stun.l.google.com:19302",
  audioElement,
  onEvent,
  onStatus,
  onDisconnect,
  onLevel,
}) {
  const mediaStream = await navigator.mediaDevices.getUserMedia({
    audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true },
  });

  // Push-to-Talk (Hold-to-Speak) default: mic starts muted until user holds button.
  const audioTracks = mediaStream.getAudioTracks();
  for (const track of audioTracks) track.enabled = false;

  const pc = new RTCPeerConnection({ iceServers: [{ urls: stunUrl }] });
  for (const track of audioTracks) pc.addTrack(track, mediaStream);

  pc.onconnectionstatechange = () => {
    if (pc.connectionState === "failed" || pc.connectionState === "closed") {
      onDisconnect?.(pc.connectionState);
    }
  };

  pc.ontrack = (event) => {
    if (audioElement && event.streams[0]) {
      audioElement.srcObject = event.streams[0];
      audioElement.play?.().catch(() => {});
    }
  };

  let activeChannel = null;
  const attachChannel = (channel) => {
    if (channel.label !== "events" && activeChannel) return;
    activeChannel = channel;
    channel.binaryType = "arraybuffer";
    channel.onmessage = (evt) => {
      const parsed = decodeEventFrame(evt.data);
      if (parsed && onEvent) onEvent(parsed);
    };
  };

  // Listen on both client-created (ordered: true) and remote-opened DataChannels.
  attachChannel(pc.createDataChannel("events", { ordered: true }));
  pc.ondatachannel = (event) => attachChannel(event.channel);

  const offer = await pc.createOffer();
  await pc.setLocalDescription(offer);
  await waitForIceGathering(pc);

  const res = await fetch(
    `https://generativelanguage.googleapis.com/v1beta/interactions/${encodeURIComponent(interactionId)}:webrtc`,
    {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "x-goog-api-key": authToken,
      },
      body: JSON.stringify({ offer_sdp: pc.localDescription?.sdp || "" }),
    },
  );

  if (!res.ok) {
    mediaStream.getTracks().forEach((t) => t.stop());
    pc.close();
    const err = new Error("Voice connection could not be completed.");
    err.status = res.status;
    throw err;
  }

  const answer = await res.json();
  if (answer.answer_sdp) {
    await pc.setRemoteDescription({ type: "answer", sdp: answer.answer_sdp });
  }

  onStatus?.("ready");

  // Optional lightweight mic-level meter so the Live Orb reacts to real voice volume.
  let audioCtx = null;
  let rafId = null;
  let meterActive = false;
  if (typeof onLevel === "function" && (window.AudioContext || window.webkitAudioContext)) {
    try {
      const Ctx = window.AudioContext || window.webkitAudioContext;
      audioCtx = new Ctx();
      const source = audioCtx.createMediaStreamSource(mediaStream);
      const analyser = audioCtx.createAnalyser();
      analyser.fftSize = 256;
      source.connect(analyser);
      const bins = new Uint8Array(analyser.frequencyBinCount);
      const tick = () => {
        if (!meterActive) return;
        analyser.getByteFrequencyData(bins);
        let sum = 0;
        for (let i = 0; i < bins.length; i++) sum += bins[i];
        onLevel(Math.min(1, sum / (bins.length * 140)));
        rafId = requestAnimationFrame(tick);
      };
      // Exposed via setSpeaking below.
      mediaStream._lcStartMeter = () => {
        if (meterActive) return;
        meterActive = true;
        audioCtx?.resume?.().catch(() => {});
        tick();
      };
      mediaStream._lcStopMeter = () => {
        meterActive = false;
        if (rafId !== null) cancelAnimationFrame(rafId);
        onLevel(0);
      };
    } catch {
      audioCtx = null;
    }
  }

  return {
    setSpeaking(active) {
      const enabled = Boolean(active);
      for (const track of audioTracks) track.enabled = enabled;
      if (enabled) mediaStream._lcStartMeter?.();
      else mediaStream._lcStopMeter?.();
    },
    sendEvent(payload) {
      if (activeChannel && activeChannel.readyState === "open") {
        activeChannel.send(JSON.stringify(payload));
        return true;
      }
      return false;
    },
    close() {
      mediaStream._lcStopMeter?.();
      audioCtx?.close?.().catch(() => {});
      mediaStream.getTracks().forEach((t) => t.stop());
      pc.close();
    },
  };
}
