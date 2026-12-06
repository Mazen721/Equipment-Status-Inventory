import { UploadCloud } from 'lucide-react';
import { useRef, useState } from 'react';

interface FileUploadZoneProps {
  accept: string;
  maxSizeMb: number;
  promptAr?: string;
  constraintsAr?: string;
  onFiles: (files: File[]) => void;
}

// DESIGN.md §10.7: idle = #f8fafc with 2px dashed border; drag-active = gold
// border + gold-tint wash; error = danger border + Arabic message + retry.
export default function FileUploadZone({
  accept,
  maxSizeMb,
  promptAr = 'اسحب الملفات هنا أو اضغط للاختيار',
  constraintsAr,
  onFiles,
}: FileUploadZoneProps) {
  const inputRef = useRef<HTMLInputElement>(null);
  const [isDragActive, setIsDragActive] = useState(false);
  const [errorAr, setErrorAr] = useState<string | null>(null);

  const maxBytes = maxSizeMb * 1024 * 1024;

  function handleFiles(fileList: FileList | null) {
    if (fileList == null) return;
    const files = Array.from(fileList);
    const oversized = files.find((file) => file.size > maxBytes);
    if (oversized != null) {
      setErrorAr(
        `حجم الملف «${oversized.name}» يتجاوز الحد الأقصى ${maxSizeMb} ميجابايت — اختر ملفًا أصغر`,
      );
      return;
    }
    setErrorAr(null);
    onFiles(files);
  }

  return (
    <div>
      <button
        type="button"
        onClick={() => inputRef.current?.click()}
        onDragOver={(event) => {
          event.preventDefault();
          setIsDragActive(true);
        }}
        onDragLeave={() => setIsDragActive(false)}
        onDrop={(event) => {
          event.preventDefault();
          setIsDragActive(false);
          handleFiles(event.dataTransfer.files);
        }}
        style={{
          width: '100%',
          minHeight: '140px',
          display: 'flex',
          flexDirection: 'column',
          alignItems: 'center',
          justifyContent: 'center',
          gap: '8px',
          padding: '20px',
          borderRadius: '14px',
          cursor: 'pointer',
          background:
            errorAr != null ? '#fef2f2' : isDragActive ? '#fbf6e0' : 'var(--color-surface-muted)',
          border: `2px dashed ${
            errorAr != null ? '#dc2626' : isDragActive ? '#d4af37' : '#cbd5e1'
          }`,
          color: 'var(--color-text-body)',
        }}
      >
        <span
          aria-hidden="true"
          style={{
            width: '44px',
            height: '44px',
            borderRadius: '12px',
            background: '#d1defc',
            color: '#04143b',
            display: 'inline-flex',
            alignItems: 'center',
            justifyContent: 'center',
          }}
        >
          <UploadCloud size={22} />
        </span>
        <span style={{ fontWeight: 600, fontSize: '15px' }}>{promptAr}</span>
        {constraintsAr != null && (
          <span style={{ fontSize: '13px', color: 'var(--color-text-muted)' }}>
            {constraintsAr}
          </span>
        )}
      </button>
      <input
        ref={inputRef}
        type="file"
        accept={accept}
        multiple
        style={{ display: 'none' }}
        onChange={(event) => {
          handleFiles(event.target.files);
          event.target.value = '';
        }}
      />
      {errorAr != null && (
        <p role="alert" style={{ color: '#b91c1c', fontSize: '13px', fontWeight: 600, marginTop: '8px' }}>
          {errorAr}
        </p>
      )}
    </div>
  );
}
