/** Small pieces shared by the "Your data" panels. */
import { AlertDialog, AlertDialogBackdrop, AlertDialogClose, AlertDialogContent, AlertDialogDescription, AlertDialogTitle, AlertDialogTrigger } from '@ui-sdk/react/alert-dialog';
import { Field, FieldLabel } from '@ui-sdk/react/field';
import { Progress, ProgressIndicator, ProgressLabel, ProgressTrack } from '@ui-sdk/react/progress';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@ui-sdk/react/select';
import { useCallback, useState, type ReactNode } from 'react';
import { LANGUAGES } from '../../protocol.ts';
import { languageName } from '../../i18n/format.ts';
import { useT } from '../../i18n/react.tsx';
import { T } from '../strings.ts';

/** Saves bytes or text as a file the learner downloads. */
export function download(data: Uint8Array | string, fileName: string, type = 'application/octet-stream'): void {
  const blob = new Blob([typeof data === 'string' ? data : (data.slice().buffer as ArrayBuffer)], { type });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = fileName;
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
}

export async function fileBytes(file: File): Promise<Uint8Array> {
  return new Uint8Array(await file.arrayBuffer());
}

export interface Task {
  busy: boolean;
  /** What is happening, or what happened last. */
  status?: string;
  progress?: number;
  error?: string;
  setStatus(status: string | undefined, progress?: number): void;
  run<T>(work: () => Promise<T>): Promise<T | undefined>;
  clear(): void;
}

/** One long-running action at a time, with its status, progress and error. */
export function useTask(): Task {
  const [busy, setBusy] = useState(false);
  const [status, setStatusText] = useState<string>();
  const [progress, setProgress] = useState<number>();
  const [error, setError] = useState<string>();
  const setStatus = useCallback((text: string | undefined, value?: number) => {
    setStatusText(text);
    setProgress(value);
  }, []);
  const run = useCallback(async <T,>(work: () => Promise<T>) => {
    setBusy(true);
    setError(undefined);
    try {
      return await work();
    } catch (e) {
      console.error('[mitaii]', e);
      setError(T.error(e instanceof Error ? e.message : String(e)));
      setStatus(undefined);
      return undefined;
    } finally {
      setBusy(false);
      setProgress(undefined);
    }
  }, [setStatus]);
  const clear = useCallback(() => {
    setStatus(undefined);
    setError(undefined);
  }, [setStatus]);
  return { busy, status, progress, error, setStatus, run, clear };
}

export function TaskStatus({ task }: { task: Task }) {
  useT();
  return (
    <div className="data-status" aria-live="polite">
      {task.busy && task.progress !== undefined ? (
        <Progress value={Math.round(task.progress * 100)}>
          <ProgressLabel>{task.status}</ProgressLabel>
          <ProgressTrack>
            <ProgressIndicator />
          </ProgressTrack>
        </Progress>
      ) : (
        task.status && <p className={task.busy ? 'muted' : undefined}>{task.status}</p>
      )}
      {task.error && (
        <p className="data-error" role="alert">
          {task.error}
        </p>
      )}
    </div>
  );
}

interface ConfirmProps {
  title: string;
  body: string;
  confirmLabel: string;
  onConfirm: () => void;
}

/** A button that asks before it acts. */
export function ConfirmButton({ label, name, disabled, ...props }: ConfirmProps & { label: string; name?: string; disabled?: boolean }) {
  return (
    <AlertDialog onOpenChange={(open, details) => !open && details.returnValue === 'confirm' && props.onConfirm()}>
      <AlertDialogTrigger disabled={disabled} aria-label={name}>
        {label}
      </AlertDialogTrigger>
      <ConfirmContent {...props} />
    </AlertDialog>
  );
}

/** The same question, opened by the caller (after a file is chosen). */
export function ConfirmDialog({ open, onOpenChange, ...props }: ConfirmProps & { open: boolean; onOpenChange: (open: boolean) => void }) {
  return (
    <AlertDialog
      open={open}
      onOpenChange={(next, details) => {
        onOpenChange(next);
        if (!next && details.returnValue === 'confirm') props.onConfirm();
      }}
    >
      <ConfirmContent {...props} />
    </AlertDialog>
  );
}

function ConfirmContent({ title, body, confirmLabel }: Omit<ConfirmProps, 'onConfirm'>) {
  useT();
  return (
    <>
      <AlertDialogBackdrop />
      <AlertDialogContent className="data-confirm">
        <AlertDialogTitle>{title}</AlertDialogTitle>
        <AlertDialogDescription>{body}</AlertDialogDescription>
        <div className="data-actions">
          <AlertDialogClose>{T.cancel}</AlertDialogClose>
          <AlertDialogClose data-variant="solid" value="confirm">
            {confirmLabel}
          </AlertDialogClose>
        </div>
      </AlertDialogContent>
    </>
  );
}

/** A labelled select over plain options. */
export function Choice<V extends string>({ label, value, options, onChange, disabled }: { label: string; value: V; options: { value: V; label: string }[]; onChange: (value: V) => void; disabled?: boolean }) {
  return (
    <Field className="data-field">
      <FieldLabel>{label}</FieldLabel>
      <Select value={value} disabled={disabled} onValueChange={(v) => v != null && onChange(v as V)}>
        <SelectTrigger>
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          {options.map((o) => (
            <SelectItem key={o.value} value={o.value}>
              {o.label}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    </Field>
  );
}

/** Value of the "all languages" choice. */
export const ALL = 'all';

export function LanguageChoice({ value, onChange, all, disabled }: { value: string; onChange: (lang: string) => void; all?: boolean; disabled?: boolean }) {
  useT();
  const options = [...(all ? [{ value: ALL, label: T.allLanguages }] : []), ...LANGUAGES.map((l) => ({ value: l.code, label: languageName(l.code) }))];
  return <Choice label={T.language} value={value} options={options} onChange={onChange} disabled={disabled} />;
}

export function Panel({ title, hint, children }: { title: string; hint?: string; children: ReactNode }) {
  return (
    <section className="data-panel" aria-label={title}>
      <h3>{title}</h3>
      {hint && <p className="section-note">{hint}</p>}
      {children}
    </section>
  );
}
