import React, { useRef, useState } from 'react';
import {
  AlertCircle,
  CheckCircle2,
  FileText,
  Mic,
  Send,
  ShieldCheck,
  Sparkles,
  Square,
  Upload,
} from 'lucide-react';
import { UserRole, VoiceEmailResult } from '../types';

interface VoiceToEmailViewProps {
  companyName: string;
  defaultLanguage: string;
  userRole: UserRole;
  accessToken: string | null;
  onSaveDraft: (params: { to: string; subject: string; body: string }) => Promise<void>;
  onRequestSend: (params: { to: string; subject: string; body: string }) => void;
}

const LANGUAGES = [
  'English',
  'Spanish',
  'French',
  'German',
  'Arabic',
  'Urdu',
  'Hindi',
  'Portuguese',
  'Italian',
  'Dutch',
];

export const VoiceToEmailView: React.FC<VoiceToEmailViewProps> = ({
  companyName,
  defaultLanguage,
  userRole,
  accessToken,
  onSaveDraft,
  onRequestSend,
}) => {
  const [recipient, setRecipient] = useState('');
  const [language, setLanguage] = useState(defaultLanguage || 'English');
  const [recording, setRecording] = useState(false);
  const [recordingSeconds, setRecordingSeconds] = useState(0);
  const [transcribing, setTranscribing] = useState(false);
  const [transcript, setTranscript] = useState('');
  const [subject, setSubject] = useState('');
  const [body, setBody] = useState('');
  const [detectedIntent, setDetectedIntent] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [successMsg, setSuccessMsg] = useState<string | null>(null);

  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const chunksRef = useRef<BlobPart[]>([]);
  const timerRef = useRef<number | null>(null);

  const canSend = ['Super Admin', 'Administrator', 'Manager'].includes(userRole);
  const canEdit = userRole !== 'Viewer';

  const processAudioBlob = async (blob: Blob, mimeType: string) => {
    if (blob.size < 400) {
      setError('Recording was empty or too short. Please record at least 1 second of speech.');
      return;
    }

    setTranscribing(true);
    setError(null);
    setSuccessMsg(null);

    try {
      const base64 = await new Promise<string>((resolve, reject) => {
        const reader = new FileReader();
        reader.onloadend = () => resolve(String(reader.result || ''));
        reader.onerror = () => reject(new Error('Failed to read recorded audio'));
        reader.readAsDataURL(blob);
      });

      const res = await fetch('/api/ai/voice-to-email', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          audioBase64: base64,
          mimeType,
          recipientEmail: recipient.trim(),
          language,
          companyName,
        }),
      });

      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.error || 'Voice transcription failed');
      }
      const result = data as VoiceEmailResult;
      setTranscript(result.transcript);
      setSubject(result.subject);
      setBody(result.body);
      setDetectedIntent(result.detectedIntent);
      setSuccessMsg('Audio transcribed and formatted. Review and edit below before saving or sending.');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Transcription error');
    } finally {
      setTranscribing(false);
    }
  };

  const startRecording = async () => {
    setError(null);
    setSuccessMsg(null);
    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
      setError('Microphone recording is not supported in this browser. Upload an audio file instead.');
      return;
    }

    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      const mimeType = MediaRecorder.isTypeSupported('audio/webm') ? 'audio/webm' : 'audio/mp4';
      const recorder = new MediaRecorder(stream, { mimeType });
      chunksRef.current = [];

      recorder.ondataavailable = (ev) => {
        if (ev.data.size > 0) chunksRef.current.push(ev.data);
      };

      recorder.onstop = () => {
        stream.getTracks().forEach((t) => t.stop());
        if (timerRef.current) window.clearInterval(timerRef.current);
        const blob = new Blob(chunksRef.current, { type: mimeType });
        void processAudioBlob(blob, mimeType);
      };

      mediaRecorderRef.current = recorder;
      recorder.start();
      setRecording(true);
      setRecordingSeconds(0);
      timerRef.current = window.setInterval(() => {
        setRecordingSeconds((s) => s + 1);
      }, 1000);
    } catch (err) {
      setError(
        err instanceof Error
          ? `Microphone permission denied or unavailable: ${err.message}`
          : 'Could not access microphone.'
      );
    }
  };

  const stopRecording = () => {
    if (mediaRecorderRef.current && recording) {
      mediaRecorderRef.current.stop();
      setRecording(false);
    }
  };

  const handleFileUpload = async (ev: React.ChangeEvent<HTMLInputElement>) => {
    const file = ev.target.files?.[0];
    if (!file) return;
    await processAudioBlob(file, file.type || 'audio/mp3');
    ev.target.value = '';
  };

  const handleRegenerateFromTranscript = async () => {
    if (!transcript.trim()) {
      setError('Enter or record a voice transcript first.');
      return;
    }
    setTranscribing(true);
    setError(null);
    try {
      const res = await fetch('/api/ai/voice-to-email', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          transcript: transcript.trim(),
          recipientEmail: recipient.trim(),
          language,
          companyName,
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Refinement failed');
      setSubject(data.subject);
      setBody(data.body);
      setDetectedIntent(data.detectedIntent);
      setSuccessMsg('Email draft regenerated from edited transcript.');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to regenerate email');
    } finally {
      setTranscribing(false);
    }
  };

  const handleSaveDraft = async () => {
    if (!recipient.trim() || !subject.trim() || !body.trim()) {
      setError('Please enter recipient email, subject, and body before saving a draft.');
      return;
    }
    setError(null);
    try {
      await onSaveDraft({ to: recipient.trim(), subject: subject.trim(), body: body.trim() });
      setSuccessMsg('Voice-generated email saved safely to Gmail Drafts.');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to save draft');
    }
  };

  return (
    <div className="space-y-6">
      <div className="bg-white border border-slate-200 rounded-xl p-6">
        <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4 pb-5 border-b border-slate-100">
          <div>
            <h1 className="font-display text-xl font-bold text-slate-900">
              Voice-to-Email Studio
            </h1>
            <p className="text-xs text-slate-500 mt-1">
              Record a voice note or upload audio. Voice Agent transcribes and formats a professional email—never sending automatically without your confirmation.
            </p>
          </div>
          <div className="flex items-center gap-2 text-xs text-emerald-700 bg-emerald-50 border border-emerald-200 rounded-lg px-3 py-2 shrink-0">
            <ShieldCheck className="w-4 h-4 shrink-0" />
            <span>Preview & explicit confirmation required</span>
          </div>
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 pt-6">
          {/* Left: Recorder & Upload Controls */}
          <div className="lg:col-span-5 space-y-5">
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                1. Recipient Email
              </label>
              <input
                type="email"
                value={recipient}
                onChange={(e) => setRecipient(e.target.value)}
                disabled={!canEdit}
                placeholder="supplier@partner.com"
                className="w-full text-sm border border-slate-200 rounded-lg px-3 py-2.5"
              />
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                2. Speech & Email Language
              </label>
              <select
                value={language}
                onChange={(e) => setLanguage(e.target.value)}
                disabled={!canEdit}
                className="w-full text-sm border border-slate-200 rounded-lg px-3 py-2.5 bg-white"
              >
                {LANGUAGES.map((lang) => (
                  <option key={lang} value={lang}>
                    {lang}
                  </option>
                ))}
              </select>
            </div>

            <div className="border border-slate-200 rounded-xl p-5 bg-slate-50 space-y-4">
              <div className="flex items-center justify-between">
                <span className="text-xs font-semibold text-slate-800">3. Capture Voice</span>
                <span className="text-xs font-mono tabular-nums text-slate-500">
                  {recording
                    ? `Recording ${Math.floor(recordingSeconds / 60)}:${String(
                        recordingSeconds % 60
                      ).padStart(2, '0')}`
                    : transcribing
                    ? 'Transcribing...'
                    : 'Ready'}
                </span>
              </div>

              <div className="flex flex-wrap items-center gap-3">
                {!recording ? (
                  <button
                    type="button"
                    onClick={startRecording}
                    disabled={!canEdit || transcribing}
                    className="inline-flex items-center gap-2 px-4 py-2.5 text-xs font-semibold text-white bg-slate-900 hover:bg-slate-800 rounded-lg transition-colors cursor-pointer disabled:opacity-50"
                  >
                    <Mic className="w-4 h-4" />
                    <span>Start Microphone</span>
                  </button>
                ) : (
                  <button
                    type="button"
                    onClick={stopRecording}
                    className="inline-flex items-center gap-2 px-4 py-2.5 text-xs font-semibold text-white bg-red-600 hover:bg-red-700 rounded-lg transition-colors cursor-pointer"
                  >
                    <Square className="w-4 h-4" />
                    <span>Stop & Transcribe</span>
                  </button>
                )}

                <label className="inline-flex items-center gap-2 px-4 py-2.5 text-xs font-semibold text-slate-700 bg-white border border-slate-300 hover:bg-slate-100 rounded-lg cursor-pointer">
                  <Upload className="w-4 h-4" />
                  <span>Upload Audio</span>
                  <input
                    type="file"
                    accept="audio/*"
                    onChange={handleFileUpload}
                    disabled={!canEdit || transcribing}
                    className="hidden"
                  />
                </label>
              </div>

              <p className="text-[11px] text-slate-500 leading-relaxed">
                Example: &ldquo;Send an email to the supplier asking why the delivery is delayed and request the new delivery date.&rdquo;
              </p>
            </div>

            <div>
              <div className="flex items-center justify-between mb-1.5">
                <label className="text-xs font-semibold text-slate-700">
                  4. Speech Transcript (Editable)
                </label>
                <button
                  type="button"
                  onClick={handleRegenerateFromTranscript}
                  disabled={!canEdit || transcribing || !transcript.trim()}
                  className="inline-flex items-center gap-1 text-xs font-medium text-blue-600 hover:text-blue-700 disabled:opacity-40 cursor-pointer"
                >
                  <Sparkles className="w-3.5 h-3.5" />
                  <span>Convert to Email</span>
                </button>
              </div>
              <textarea
                value={transcript}
                onChange={(e) => setTranscript(e.target.value)}
                disabled={!canEdit}
                rows={4}
                placeholder="Transcribed speech appears here, or type/paste spoken notes..."
                className="w-full text-xs border border-slate-200 rounded-lg px-3 py-2.5 leading-relaxed"
              />
            </div>
          </div>

          {/* Right: Generated Email Preview & Confirmation */}
          <div className="lg:col-span-7 border border-slate-200 rounded-xl p-5 flex flex-col justify-between space-y-4">
            <div className="space-y-4">
              <div className="flex items-center justify-between">
                <span className="text-xs font-semibold text-slate-800">
                  5. Generated Professional Email Preview
                </span>
                {detectedIntent && (
                  <span className="text-xs text-slate-500">Intent: {detectedIntent}</span>
                )}
              </div>

              {error && (
                <div className="p-3 rounded-lg bg-red-50 border border-red-200 flex items-start gap-2 text-xs text-red-700">
                  <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
                  <span>{error}</span>
                </div>
              )}

              {successMsg && (
                <div className="p-3 rounded-lg bg-emerald-50 border border-emerald-200 flex items-start gap-2 text-xs text-emerald-800">
                  <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5" />
                  <span>{successMsg}</span>
                </div>
              )}

              <div>
                <label className="block text-xs font-medium text-slate-600 mb-1">
                  Generated Subject
                </label>
                <input
                  type="text"
                  value={subject}
                  onChange={(e) => setSubject(e.target.value)}
                  disabled={!canEdit}
                  placeholder="Subject will appear here..."
                  className="w-full text-sm font-medium border border-slate-200 rounded-lg px-3 py-2"
                />
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-600 mb-1">
                  Generated Email Body
                </label>
                <textarea
                  value={body}
                  onChange={(e) => setBody(e.target.value)}
                  disabled={!canEdit}
                  rows={11}
                  placeholder="Professional email draft will appear here for review and editing..."
                  className="w-full text-sm border border-slate-200 rounded-lg px-3 py-2.5 leading-relaxed"
                />
              </div>
            </div>

            <div className="pt-4 border-t border-slate-100 flex flex-wrap items-center justify-between gap-3">
              <button
                type="button"
                onClick={handleSaveDraft}
                disabled={!canEdit || !accessToken || !body.trim()}
                className="inline-flex items-center gap-2 px-4 py-2 text-xs font-semibold text-slate-700 bg-white border border-slate-300 hover:bg-slate-50 rounded-lg cursor-pointer disabled:opacity-50"
              >
                <FileText className="w-4 h-4" />
                <span>Save as Gmail Draft</span>
              </button>

              {canSend ? (
                <button
                  type="button"
                  onClick={() =>
                    onRequestSend({
                      to: recipient.trim(),
                      subject: subject.trim(),
                      body: body.trim(),
                    })
                  }
                  disabled={!accessToken || !recipient.trim() || !subject.trim() || !body.trim()}
                  className="inline-flex items-center gap-2 px-4 py-2 text-xs font-semibold text-white bg-slate-900 hover:bg-slate-800 rounded-lg cursor-pointer disabled:opacity-50"
                >
                  <Send className="w-4 h-4" />
                  <span>Confirm & Send Email</span>
                </button>
              ) : (
                <span className="text-xs text-slate-500">
                  Only Managers or Admins can send directly; save as draft for approval.
                </span>
              )}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};
