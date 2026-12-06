import React, { useState, useEffect, useRef } from 'react';

interface TimeSegmentedInputProps {
  value: string; // Formato esperado "HH:MM:SS" (o "HH:MM")
  onChange: (newTime: string) => void;
  disabled?: boolean;
  className?: string;
}

/**
 * Componente de entrada segmentada [ HH ] : [ MM ] : [ SS ]
 * con separadores visuales fijos.
 * Cada cuadrante es independiente, no tiene saltos automáticos al teclear,
 * y permite escribir con total libertad hasta 2 dígitos.
 */
export const TimeSegmentedInput: React.FC<TimeSegmentedInputProps> = ({
  value,
  onChange,
  disabled = false,
  className = '',
}) => {
  // Descomponer el valor inicial en HH, MM, SS
  const parseParts = (val: string): [string, string, string] => {
    if (!val) return ['00', '00', '00'];
    const clean = val.replace(/[^0-9:]/g, '').trim();
    if (clean.includes(':')) {
      const parts = clean.split(':');
      const h = String(Math.min(23, Math.max(0, parseInt(parts[0], 10) || 0))).padStart(2, '0');
      const m = String(Math.min(59, Math.max(0, parseInt(parts[1], 10) || 0))).padStart(2, '0');
      const s = String(Math.min(59, Math.max(0, parseInt(parts[2], 10) || 0))).padStart(2, '0');
      return [h, m, s];
    }
    const d = clean.slice(0, 6);
    if (d.length <= 2) {
      return [String(Math.min(23, parseInt(d, 10) || 0)).padStart(2, '0'), '00', '00'];
    }
    if (d.length <= 4) {
      return [
        String(Math.min(23, parseInt(d.slice(0, 2), 10) || 0)).padStart(2, '0'),
        String(Math.min(59, parseInt(d.slice(2, 4), 10) || 0)).padStart(2, '0'),
        '00',
      ];
    }
    return [
      String(Math.min(23, parseInt(d.slice(0, 2), 10) || 0)).padStart(2, '0'),
      String(Math.min(59, parseInt(d.slice(2, 4), 10) || 0)).padStart(2, '0'),
      String(Math.min(59, parseInt(d.slice(4, 6), 10) || 0)).padStart(2, '0'),
    ];
  };

  const [initialH, initialM, initialS] = parseParts(value);
  const [hh, setHh] = useState<string>(initialH);
  const [mm, setMm] = useState<string>(initialM);
  const [ss, setSs] = useState<string>(initialS);
  const [isFocused, setIsFocused] = useState<boolean>(false);

  const hhRef = useRef<HTMLInputElement>(null);
  const mmRef = useRef<HTMLInputElement>(null);
  const ssRef = useRef<HTMLInputElement>(null);

  // Sincronizar solo cuando cambia externamente el valor y el usuario no está editando activamente
  useEffect(() => {
    if (!isFocused) {
      const [newH, newM, newS] = parseParts(value);
      setHh(newH);
      setMm(newM);
      setSs(newS);
    }
  }, [value, isFocused]);

  // Emitir cambio concatenado "HH:MM:SS" hacia el padre
  const emitTime = (hVal: string, mVal: string, sVal: string) => {
    const safeH = String(Math.min(23, Math.max(0, parseInt(hVal, 10) || 0))).padStart(2, '0');
    const safeM = String(Math.min(59, Math.max(0, parseInt(mVal, 10) || 0))).padStart(2, '0');
    const safeS = String(Math.min(59, Math.max(0, parseInt(sVal, 10) || 0))).padStart(2, '0');
    onChange(`${safeH}:${safeM}:${safeS}`);
  };

  // Pegado de tiempo (ej. "02:15:00")
  const handlePaste = (e: React.ClipboardEvent<HTMLInputElement>) => {
    e.preventDefault();
    const text = e.clipboardData.getData('text');
    const [pastedH, pastedM, pastedS] = parseParts(text);
    setHh(pastedH);
    setMm(pastedM);
    setSs(pastedS);
    emitTime(pastedH, pastedM, pastedS);
  };

  // --- CUADRANTE HORAS (00-23) ---
  const handleHhChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    // Solo permitir hasta 2 dígitos numéricos sin saltar de casilla
    const filtered = e.target.value.replace(/[^0-9]/g, '').slice(0, 2);
    setHh(filtered);
    emitTime(filtered, mm, ss);
  };

  const handleHhBlur = () => {
    let formatted = '00';
    if (hh.trim() !== '') {
      const num = parseInt(hh, 10);
      const clamped = isNaN(num) ? 0 : Math.min(23, Math.max(0, num));
      formatted = String(clamped).padStart(2, '0');
    }
    setHh(formatted);
    emitTime(formatted, mm, ss);
  };

  const handleHhKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      (e.target as HTMLInputElement).blur();
      return;
    }
    // Navegación con flecha derecha
    if (e.key === 'ArrowRight' && e.currentTarget.selectionStart === e.currentTarget.value.length) {
      e.preventDefault();
      mmRef.current?.focus();
      mmRef.current?.select();
      return;
    }
    // Bloquear teclas no numéricas
    if (!/^[0-9]$/.test(e.key) && ![
      'Backspace', 'Delete', 'Tab', 'ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', 'Escape', 'Home', 'End'
    ].includes(e.key) && !e.ctrlKey && !e.metaKey) {
      e.preventDefault();
    }
  };

  // --- CUADRANTE MINUTOS (00-59) ---
  const handleMmChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    // Solo permitir hasta 2 dígitos numéricos sin saltar de casilla
    const filtered = e.target.value.replace(/[^0-9]/g, '').slice(0, 2);
    setMm(filtered);
    emitTime(hh, filtered, ss);
  };

  const handleMmBlur = () => {
    let formatted = '00';
    if (mm.trim() !== '') {
      const num = parseInt(mm, 10);
      const clamped = isNaN(num) ? 0 : Math.min(59, Math.max(0, num));
      formatted = String(clamped).padStart(2, '0');
    }
    setMm(formatted);
    emitTime(hh, formatted, ss);
  };

  const handleMmKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      (e.target as HTMLInputElement).blur();
      return;
    }
    // Navegación con flechas
    if (e.key === 'ArrowRight' && e.currentTarget.selectionStart === e.currentTarget.value.length) {
      e.preventDefault();
      ssRef.current?.focus();
      ssRef.current?.select();
      return;
    }
    if (e.key === 'ArrowLeft' && e.currentTarget.selectionStart === 0) {
      e.preventDefault();
      hhRef.current?.focus();
      hhRef.current?.select();
      return;
    }
    // Bloquear teclas no numéricas
    if (!/^[0-9]$/.test(e.key) && ![
      'Backspace', 'Delete', 'Tab', 'ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', 'Escape', 'Home', 'End'
    ].includes(e.key) && !e.ctrlKey && !e.metaKey) {
      e.preventDefault();
    }
  };

  // --- CUADRANTE SEGUNDOS (00-59) ---
  const handleSsChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    // Solo permitir hasta 2 dígitos numéricos sin saltar de casilla
    const filtered = e.target.value.replace(/[^0-9]/g, '').slice(0, 2);
    setSs(filtered);
    emitTime(hh, mm, filtered);
  };

  const handleSsBlur = () => {
    let formatted = '00';
    if (ss.trim() !== '') {
      const num = parseInt(ss, 10);
      const clamped = isNaN(num) ? 0 : Math.min(59, Math.max(0, num));
      formatted = String(clamped).padStart(2, '0');
    }
    setSs(formatted);
    emitTime(hh, mm, formatted);
  };

  const handleSsKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      (e.target as HTMLInputElement).blur();
      return;
    }
    // Navegación con flecha izquierda
    if (e.key === 'ArrowLeft' && e.currentTarget.selectionStart === 0) {
      e.preventDefault();
      mmRef.current?.focus();
      mmRef.current?.select();
      return;
    }
    // Bloquear teclas no numéricas
    if (!/^[0-9]$/.test(e.key) && ![
      'Backspace', 'Delete', 'Tab', 'ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', 'Escape', 'Home', 'End'
    ].includes(e.key) && !e.ctrlKey && !e.metaKey) {
      e.preventDefault();
    }
  };

  return (
    <div
      className={`inline-flex items-center gap-0.5 bg-slate-50 hover:bg-white focus-within:bg-white border border-slate-200 hover:border-slate-300 focus-within:border-blue-500 focus-within:ring-2 focus-within:ring-blue-100 rounded-lg px-2 py-1 transition-all shadow-2xs font-mono select-none ${className}`}
      onFocus={() => setIsFocused(true)}
      onBlur={() => {
        setTimeout(() => {
          if (!hhRef.current?.matches(':focus') && !mmRef.current?.matches(':focus') && !ssRef.current?.matches(':focus')) {
            setIsFocused(false);
          }
        }, 60);
      }}
    >
      {/* 1. Casilla Horas (0-23) */}
      <input
        ref={hhRef}
        type="text"
        inputMode="numeric"
        pattern="[0-9]*"
        maxLength={2}
        disabled={disabled}
        value={hh}
        onFocus={(e) => e.currentTarget.select()}
        onClick={(e) => e.currentTarget.select()}
        onChange={handleHhChange}
        onBlur={handleHhBlur}
        onKeyDown={handleHhKeyDown}
        onPaste={handlePaste}
        placeholder="00"
        title="Horas (00 a 23). Clic para sobrescribir directamente."
        className="w-6 text-center font-mono font-bold text-xs text-blue-900 bg-transparent rounded focus:bg-blue-100/60 focus:outline-none transition-colors cursor-text"
      />

      {/* Separador fijo 1 */}
      <span className="text-slate-400 font-bold text-xs select-none px-0.5 leading-none">
        :
      </span>

      {/* 2. Casilla Minutos (0-59) */}
      <input
        ref={mmRef}
        type="text"
        inputMode="numeric"
        pattern="[0-9]*"
        maxLength={2}
        disabled={disabled}
        value={mm}
        onFocus={(e) => e.currentTarget.select()}
        onClick={(e) => e.currentTarget.select()}
        onChange={handleMmChange}
        onBlur={handleMmBlur}
        onKeyDown={handleMmKeyDown}
        onPaste={handlePaste}
        placeholder="00"
        title="Minutos (00 a 59). Clic para sobrescribir directamente."
        className="w-6 text-center font-mono font-bold text-xs text-blue-900 bg-transparent rounded focus:bg-blue-100/60 focus:outline-none transition-colors cursor-text"
      />

      {/* Separador fijo 2 */}
      <span className="text-slate-400 font-bold text-xs select-none px-0.5 leading-none">
        :
      </span>

      {/* 3. Casilla Segundos (0-59) */}
      <input
        ref={ssRef}
        type="text"
        inputMode="numeric"
        pattern="[0-9]*"
        maxLength={2}
        disabled={disabled}
        value={ss}
        onFocus={(e) => e.currentTarget.select()}
        onClick={(e) => e.currentTarget.select()}
        onChange={handleSsChange}
        onBlur={handleSsBlur}
        onKeyDown={handleSsKeyDown}
        onPaste={handlePaste}
        placeholder="00"
        title="Segundos (00 a 59). Clic para sobrescribir directamente."
        className="w-6 text-center font-mono font-bold text-xs text-blue-900 bg-transparent rounded focus:bg-blue-100/60 focus:outline-none transition-colors cursor-text"
      />
    </div>
  );
};
