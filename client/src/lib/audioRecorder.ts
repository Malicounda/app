/**
 * Helper partagé d'enregistrement de notes vocales optimisé pour PC (Windows/macOS, Chrome/Edge/Electron)
 * et Mobile (Android/iOS WebView) :
 * - Contraintes micro voix explicites (echoCancellation, noiseSuppression, autoGainControl) avec repli
 * - Normalisation dynamique du volume micro PC (DynamicsCompressorNode) + mesure RMS temps réel (AnalyserNode)
 * - Détection de micro muet / sélection d'entrée audio PC si plusieurs micros sont présents
 * - Finalisation propre (requestData + flush complet dans onstop) et MIME propre sans paramètres codecs
 */

export interface AudioInputOption {
  deviceId: string;
  label: string;
}

export interface VoiceRecorderSession {
  stop: (shouldEmit: boolean) => Promise<File | null>;
  getStream: () => MediaStream;
}

const MAX_VOICE_BYTES = 5 * 1024 * 1024;

export function isVoiceRecordingSupported(): boolean {
  return (
    typeof navigator !== 'undefined' &&
    Boolean(navigator.mediaDevices?.getUserMedia) &&
    typeof MediaRecorder !== 'undefined'
  );
}

/** Liste les microphones disponibles sur l'appareil (utile sur PC Windows avec plusieurs entrées). */
export async function listAudioInputDevices(): Promise<AudioInputOption[]> {
  if (typeof navigator === 'undefined' || !navigator.mediaDevices?.enumerateDevices) {
    return [];
  }
  try {
    const devices = await navigator.mediaDevices.enumerateDevices();
    return devices
      .filter((d) => d.kind === 'audioinput')
      .map((d, idx) => ({
        deviceId: d.deviceId,
        label: d.label?.trim() || `Microphone ${idx + 1}`,
      }));
  } catch {
    return [];
  }
}

function pickBestAudioMime(): { recorderMime: string; cleanMime: string; ext: string } {
  const candidates: Array<{ recorderMime: string; cleanMime: string; ext: string }> = [
    { recorderMime: 'audio/webm;codecs=opus', cleanMime: 'audio/webm', ext: 'webm' },
    { recorderMime: 'audio/webm', cleanMime: 'audio/webm', ext: 'webm' },
    { recorderMime: 'audio/ogg;codecs=opus', cleanMime: 'audio/ogg', ext: 'ogg' },
    { recorderMime: 'audio/ogg', cleanMime: 'audio/ogg', ext: 'ogg' },
    { recorderMime: 'audio/mp4;codecs=mp4a.40.2', cleanMime: 'audio/mp4', ext: 'm4a' },
    { recorderMime: 'audio/mp4', cleanMime: 'audio/mp4', ext: 'm4a' },
  ];
  for (const c of candidates) {
    try {
      if (typeof MediaRecorder.isTypeSupported === 'function' && MediaRecorder.isTypeSupported(c.recorderMime)) {
        return c;
      }
    } catch {
      // ignore unsupported check
    }
  }
  return { recorderMime: '', cleanMime: 'audio/webm', ext: 'webm' };
}

async function acquireMicrophoneStream(deviceId?: string): Promise<MediaStream> {
  const exactAudio: MediaTrackConstraints = {
    echoCancellation: true,
    noiseSuppression: true,
    autoGainControl: true,
    channelCount: { ideal: 1 },
    sampleRate: { ideal: 48000 },
    ...(deviceId && deviceId !== 'default' ? { deviceId: { exact: deviceId } } : {}),
  };

  try {
    return await navigator.mediaDevices.getUserMedia({ audio: exactAudio, video: false });
  } catch {
    // Repli permissif si un pilote PC rejette sampleRate/channelCount ou un deviceId expiré
    if (deviceId && deviceId !== 'default') {
      try {
        return await navigator.mediaDevices.getUserMedia({
          audio: { deviceId: { ideal: deviceId } },
          video: false,
        });
      } catch {
        // continue to generic fallback
      }
    }
    return navigator.mediaDevices.getUserMedia({ audio: true, video: false });
  }
}

export async function startEnhancedVoiceRecording(options?: {
  deviceId?: string;
  onLevel?: (level0to100: number) => void;
  onSilentWarning?: (isSilent: boolean) => void;
  onDevicesLoaded?: (devices: AudioInputOption[]) => void;
}): Promise<VoiceRecorderSession> {
  const rawStream = await acquireMicrophoneStream(options?.deviceId);

  // Après autorisation micro, enumerateDevices expose les vrais libellés PC
  if (options?.onDevicesLoaded) {
    void listAudioInputDevices().then((list) => options.onDevicesLoaded?.(list));
  }

  let audioCtx: AudioContext | null = null;
  let recordStream: MediaStream = rawStream;
  let meterRafId: number | null = null;
  let maxPeakObserved = 0;
  const startedAt = Date.now();

  // Chaîne Web Audio légère : niveau vocal équilibré (compresseur doux) + vu-mètre temps réel
  try {
    const AudioCtx =
      (window as any).AudioContext || (window as any).webkitAudioContext;
    if (AudioCtx) {
      const ctx: AudioContext = new AudioCtx();
      audioCtx = ctx;
      if (ctx.state === 'suspended') {
        await ctx.resume().catch(() => {});
      }
      const source = ctx.createMediaStreamSource(rawStream);
      const gain = ctx.createGain();
      gain.gain.value = 1.25;

      const compressor = ctx.createDynamicsCompressor();
      compressor.threshold.value = -28;
      compressor.knee.value = 24;
      compressor.ratio.value = 4;
      compressor.attack.value = 0.005;
      compressor.release.value = 0.15;

      const analyser = ctx.createAnalyser();
      analyser.fftSize = 512;
      analyser.smoothingTimeConstant = 0.65;

      const destination = ctx.createMediaStreamDestination();
      source.connect(gain);
      gain.connect(compressor);
      compressor.connect(analyser);
      compressor.connect(destination);

      if (destination.stream && destination.stream.getAudioTracks().length > 0) {
        recordStream = destination.stream;
      }

      const dataArray = new Uint8Array(analyser.fftSize);
      const tickMeter = () => {
        if (!audioCtx || audioCtx.state === 'closed') return;
        analyser.getByteTimeDomainData(dataArray);
        let sumSq = 0;
        for (let i = 0; i < dataArray.length; i += 1) {
          const centered = (dataArray[i] - 128) / 128;
          sumSq += centered * centered;
        }
        const rms = Math.sqrt(sumSq / dataArray.length);
        const pct = Math.min(100, Math.round(rms * 340));
        if (pct > maxPeakObserved) maxPeakObserved = pct;
        options?.onLevel?.(pct);
        if (options?.onSilentWarning && Date.now() - startedAt > 2400) {
          options.onSilentWarning(maxPeakObserved < 3);
        }
        meterRafId = window.requestAnimationFrame(tickMeter);
      };
      meterRafId = window.requestAnimationFrame(tickMeter);
    }
  } catch {
    // Si Web Audio est indisponible, on enregistre directement le flux micro brut
    recordStream = rawStream;
  }

  const picked = pickBestAudioMime();
  let recorder: MediaRecorder;
  try {
    const recOpts: MediaRecorderOptions = { audioBitsPerSecond: 64000 };
    if (picked.recorderMime) recOpts.mimeType = picked.recorderMime;
    recorder = new MediaRecorder(recordStream, recOpts);
  } catch {
    recorder = picked.recorderMime
      ? new MediaRecorder(recordStream, { mimeType: picked.recorderMime })
      : new MediaRecorder(recordStream);
  }

  const chunks: Blob[] = [];
  recorder.ondataavailable = (ev: BlobEvent) => {
    if (ev.data && ev.data.size > 0) {
      chunks.push(ev.data);
    }
  };

  let cleanedUp = false;
  const cleanup = () => {
    if (cleanedUp) return;
    cleanedUp = true;
    if (meterRafId !== null) {
      window.cancelAnimationFrame(meterRafId);
      meterRafId = null;
    }
    rawStream.getTracks().forEach((t) => {
      try { t.stop(); } catch {}
    });
    if (recordStream !== rawStream) {
      recordStream.getTracks().forEach((t) => {
        try { t.stop(); } catch {}
      });
    }
    if (audioCtx && audioCtx.state !== 'closed') {
      void audioCtx.close().catch(() => {});
    }
    audioCtx = null;
  };

  // Timeslice 250ms : capture continue fiable sur Windows Chrome/Edge/Electron et Android
  recorder.start(250);

  const stop = (shouldEmit: boolean): Promise<File | null> =>
    new Promise((resolve, reject) => {
      const finalize = () => {
        const rawMime = recorder.mimeType || picked.recorderMime || picked.cleanMime;
        const cleanMime = String(rawMime || picked.cleanMime).split(';')[0].trim() || 'audio/webm';
        const ext = cleanMime.includes('mp4')
          ? 'm4a'
          : cleanMime.includes('ogg')
            ? 'ogg'
            : picked.ext || 'webm';
        const capturedChunks = chunks.slice();
        cleanup();

        if (!shouldEmit || capturedChunks.length === 0) {
          resolve(null);
          return;
        }
        const blob = new Blob(capturedChunks, { type: cleanMime });
        if (blob.size <= 0) {
          resolve(null);
          return;
        }
        if (blob.size > MAX_VOICE_BYTES) {
          reject(new Error('La note vocale dépasse la taille maximale de 5 Mo.'));
          return;
        }
        const file = new File([blob], `note-vocale-${Date.now()}.${ext}`, { type: cleanMime });
        resolve(file);
      };

      if (recorder.state === 'inactive') {
        finalize();
        return;
      }

      recorder.onstop = finalize;
      recorder.onerror = () => {
        cleanup();
        reject(new Error("Erreur lors de la finalisation de l'enregistrement vocal."));
      };

      try {
        if (typeof recorder.requestData === 'function' && recorder.state === 'recording') {
          recorder.requestData();
        }
      } catch {
        // ignore requestData errors on browsers that don't need it
      }
      try {
        recorder.stop();
      } catch {
        finalize();
      }
    });

  return {
    stop,
    getStream: () => rawStream,
  };
}
