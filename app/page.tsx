'use client';

import { useState, useEffect, useRef } from 'react';
import { CheckCircle, Lock, Sun, Moon, Copy, Loader2, Download, FileText, ChevronDown, History, Info, Rocket, MoreHorizontal, Headphones, X, Camera, Image as ImageIcon, Trash2 } from 'lucide-react';
import { UserButton, useUser } from '@clerk/nextjs';
import { useRouter } from 'next/navigation';
import jsPDF from 'jspdf';
import ReactMarkdown from 'react-markdown';
import { getTemplatesByCategory, Template } from '../lib/templates';

// ----------------------------------------------------------------------------------

type Mode = 'hep' | 'ergo' | 'altenpflege' | 'logopaedie' | 'physio' | 'ergotherapie' | 'ambulant' | 'cm_hep' | 'sozialpaedagogik' | 'heilpaedagogik' | 'arbeitserziehung' | 'krankenpflege';
type SubscriptionStatus = 'active' | 'inactive';
type Theme = 'light' | 'dark';

// Randfarbe (Statusleiste der installierten App) je Berufsgruppe.
// Werte = die bg-<farbe>-600 der jeweiligen Berufsgruppen-Schaltflaeche.
const MODE_THEME_COLORS: Record<Mode, string> = {
  hep: '#4f46e5',
  ergo: '#c026d3',
  altenpflege: '#e11d48',
  logopaedie: '#d97706',
  physio: '#0284c7',
  ergotherapie: '#7c3aed',
  ambulant: '#0891b2',
  cm_hep: '#0d9488',
  sozialpaedagogik: '#059669',
  heilpaedagogik: '#65a30d',
  arbeitserziehung: '#ea580c',
  krankenpflege: '#2563eb',
};

export default function Home() {
  const { user, isLoaded } = useUser();
  const router = useRouter();
  const [mode, setMode] = useState<Mode>('hep');
  const [notes, setNotes] = useState('');
  const [clientName, setClientName] = useState('');
  
  const userEmail = user?.primaryEmailAddress?.emailAddress || user?.emailAddresses?.[0]?.emailAddress;
  const isAdmin = userEmail === 'niklas.h112@gmail.com';
  
  const clerkSubscriptionStatus = user?.publicMetadata?.subscriptionStatus as string | undefined;
  const subscriptionStatus: SubscriptionStatus = 
    isAdmin || clerkSubscriptionStatus === 'active' ? 'active' : 'inactive';
  const [theme, setTheme] = useState<Theme>('light');
  const [generatedText, setGeneratedText] = useState('');
  // Sätze, die durch die Notizen nicht gedeckt sind (Nachprüfung im Server), plus Flag, ob die
  // Prüfung überhaupt laufen konnte. In einer Fachdokumentation darf nichts Erfundenes landen.
  const [unbelegteSaetze, setUnbelegteSaetze] = useState<string[]>([]);
  const [pruefungFehlgeschlagen, setPruefungFehlgeschlagen] = useState(false);
  const [isGenerating, setIsGenerating] = useState(false);
  const [copySuccess, setCopySuccess] = useState(false);
  const [lastDocumentType, setLastDocumentType] = useState<string | null>(null);
  const [reportCount, setReportCount] = useState(0);
  const [showPaywall, setShowPaywall] = useState(false);
  // In der Play-App (TWA) läuft die Seite mit dem Referrer android-app://<paket>.
  // Dort dürfen keine digitalen Abos verkauft werden (Play-Billing-Regel),
  // deshalb wird der Kauf-Pfad in der App gar nicht erst angeboten.
  const [istApp, setIstApp] = useState(false);
  // Limit kommt vom Server: 3 + Kulanzguthaben (bonusReports in den Clerk-Metadaten),
  // damit Tester:innen zusätzliche Gratis-Berichte bekommen können.
  const [FREE_REPORT_LIMIT, setReportLimit] = useState(3);
  const [showTemplates, setShowTemplates] = useState(false);
  const [showSupport, setShowSupport] = useState(false);
  const [supportName, setSupportName] = useState('');
  const [supportEmail, setSupportEmail] = useState('');
  const [supportMessage, setSupportMessage] = useState('');
  const [supportSending, setSupportSending] = useState(false);
  const [supportSent, setSupportSent] = useState(false);
  const [showMore, setShowMore] = useState(false);   // Mobile-Menü im Header (Updates/Admin)
  // Begrüßung für neue Nutzer:innen — einmalig. Ob sie schon gesehen wurde, merkt sich
  // der Server (Clerk-Metadaten welcomeSeen), damit sie nicht pro Gerät neu aufpoppt.
  const [showWillkommen, setShowWillkommen] = useState(false);
  // Einziges Wahrheitskriterium für die Paywall: das Signal des Servers.
  // Eine Client-Zahl (reportCount >= Limit) darf NICHT sperren — sie ist beim Laden
  // noch unbekannt und sperrte Tester:innen zu früh.
  const [limitErreicht, setLimitErreicht] = useState(false);

  // --- Notiz-Foto (Texterkennung) ---
  const [ocrLaeuft, setOcrLaeuft] = useState(false);
  const [ocrMeldung, setOcrMeldung] = useState('');
  // Zwei getrennte Felder: nur so oeffnet 'capture' zuverlaessig die Kamera und das
  // Feld ohne capture die Galerie (manche Android-Browser zeigen sonst nur den Dateipicker).
  const fotoKameraRef = useRef<HTMLInputElement>(null);
  const fotoGalerieRef = useRef<HTMLInputElement>(null);

  // Bild im Browser verkleinern: Handyfotos sind 3-5 MB, und Ollama Cloud mag keine
  // progressiven JPEGs (HTTP 500) — Canvas liefert immer ein Baseline-JPEG.
  const bildVerkleinern = (file: File): Promise<string> =>
    new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onerror = () => reject(new Error('Datei konnte nicht gelesen werden'));
      reader.onload = () => {
        const img = new window.Image();
        img.onerror = () => reject(new Error('Bild konnte nicht geöffnet werden'));
        img.onload = () => {
          const maxKante = 1600;
          const skala = Math.min(1, maxKante / Math.max(img.width, img.height));
          const canvas = document.createElement('canvas');
          canvas.width = Math.round(img.width * skala);
          canvas.height = Math.round(img.height * skala);
          const ctx = canvas.getContext('2d');
          if (!ctx) return reject(new Error('Canvas nicht verfügbar'));
          ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
          resolve(canvas.toDataURL('image/jpeg', 0.85));
        };
        img.src = String(reader.result);
      };
      reader.readAsDataURL(file);
    });

  const zuruecksetzen = () => {
    if (fotoKameraRef.current) fotoKameraRef.current.value = '';
    if (fotoGalerieRef.current) fotoGalerieRef.current.value = '';
  };

  const handleNotizFoto = async (file: File | undefined) => {
    if (!file) return;
    const name = (file.name || '').toLowerCase();
    if (name.endsWith('.heic') || name.endsWith('.heif') || file.type === 'image/heic' || file.type === 'image/heif') {
      setOcrMeldung('HEIC-Bilder kann der Browser nicht umwandeln — bitte das Foto als JPEG oder PNG auswählen.');
      zuruecksetzen();
      return;
    }
    setOcrLaeuft(true);
    setOcrMeldung('Foto wird gelesen …');
    try {
      const bild = await bildVerkleinern(file);
      const res = await fetch('/api/ocr', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ image: bild }),
      });
      const data = await res.json();
      if (!res.ok || !data.text) {
        setOcrMeldung(data.error || 'Texterkennung fehlgeschlagen.');
        return;
      }
      // Anhängen statt überschreiben — vorhandene Notizen bleiben erhalten.
      const erkannt = String(data.text).trim();
      setNotes((vorher) => (vorher.trim() ? `${vorher.trimEnd()}\n${erkannt}` : erkannt));
      setOcrMeldung('Text übernommen — bitte prüfen und korrigieren.');
    } catch (e: any) {
      setOcrMeldung(
        e?.message
          ? `Bild konnte nicht gelesen werden (${e.message}) — bitte ein JPEG- oder PNG-Foto wählen.`
          : 'Texterkennung fehlgeschlagen.'
      );
    } finally {
      setOcrLaeuft(false);
      zuruecksetzen();
    }
  };

  // Speichert den Bericht in der Historie (Clerk-Metadaten).
  // WICHTIG: Der Freemium-Zähler wird hier NICHT mehr erhöht — das macht
  // /api/generate serverseitig genau einmal pro Bericht (vorher zählte das
  // Frontend doppelt: saveReport() und danach nochmal direkt).
  const saveReport = async (data: any) => {
    try {
      await fetch('/api/reports', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(data),
      });
    } catch (e) {
      console.error('saveReport Fehler:', e);
    }
  };

  // Hole Report-Counter vom Server
  useEffect(() => {
    const savedTheme = localStorage.getItem('theme') as Theme;
    if (savedTheme) {
      setTheme(savedTheme);
    } else if (window.matchMedia('(prefers-color-scheme: dark)').matches) {
      setTheme('dark');
    }

    // Hole aktuellen Counter vom Server
    const fetchReportCount = async () => {
      try {
        const response = await fetch('/api/track-report', {
          method: 'GET',
          cache: 'no-store',
        });
        const data = await response.json();
        if (response.ok) {
          setReportCount(data.reportCount || 0);
          if (typeof data.reportLimit === 'number' && data.reportLimit > 0) {
            setReportLimit(data.reportLimit);
          }
          if (typeof data.limitReached === 'boolean') {
            setLimitErreicht(data.limitReached);
          }
          // LocalStorage als Backup
          localStorage.setItem('reportCount', (data.reportCount || 0).toString());
        }
      } catch (error) {
        // Fallback: Nutze localStorage
        const savedCount = localStorage.getItem('reportCount');
        if (savedCount) {
          setReportCount(parseInt(savedCount, 10));
        }
      }
    };

    fetchReportCount();
  }, []);

  // Auto-Paywall: nur wenn der SERVER das Limit als erreicht meldet
  useEffect(() => {
    if (isLoaded && user && !isAdmin && limitErreicht) {
      const timer = setTimeout(() => {
        setShowPaywall(true);
      }, 1000);
      return () => clearTimeout(timer);
    }
  }, [isLoaded, user, isAdmin, limitErreicht]);

  // Solange ein Dialog offen ist, darf der Hintergrund nicht mitscrollen —
  // sonst scrollt auf dem Handy die Seite statt des Dialogs.
  useEffect(() => {
    document.body.style.overflow = showPaywall || showSupport || showWillkommen ? 'hidden' : '';
    return () => {
      document.body.style.overflow = '';
    };
  }, [showPaywall, showSupport, showWillkommen]);

  // Begrüßung nur einmal zeigen — der Server entscheidet anhand der Clerk-Metadaten.
  useEffect(() => {
    if (!isLoaded || !user) return;
    let abgebrochen = false;
    (async () => {
      try {
        const res = await fetch('/api/welcome', { cache: 'no-store' });
        if (!res.ok) return;
        const data = await res.json();
        if (!abgebrochen && data.zeigen === true) setShowWillkommen(true);
      } catch {
        // Die Begrüßung ist Beiwerk — ein Fehler hier darf die App nicht stören.
      }
    })();
    return () => {
      abgebrochen = true;
    };
  }, [isLoaded, user]);

  // Schließen (Knopf ODER ✕) vermerkt den Text als gesehen, sonst kommt er beim
  // nächsten Besuch wieder.
  const willkommenSchliessen = () => {
    setShowWillkommen(false);
    fetch('/api/welcome', { method: 'POST' }).catch(() => {});
  };

  useEffect(() => {
    setIstApp(document.referrer.startsWith('android-app://'));
  }, []);

  const toggleTheme = () => {
    const newTheme = theme === 'light' ? 'dark' : 'light';
    setTheme(newTheme);
    localStorage.setItem('theme', newTheme);
  };

  const [selectedTemplate, setSelectedTemplate] = useState<Template | null>(null);

  const selectTemplate = (template: Template) => {
    // Vorlage als Kriterien markieren (Variante B): KEIN Text wird ins Feld geschrieben,
    // der User sieht nur die Auswahl, die KI generiert nach den Kriterien.
    setSelectedTemplate(template.id === selectedTemplate?.id ? null : template);
    setShowTemplates(false);
  };

  // Berufsgruppen wechseln: Vorlage zurücksetzen, damit keine alte Vorlage einer anderen
  // Berufsgruppe fälschlich weiterwirkt (User-Wunsch 2026-09-19).
  const changeMode = (mode: Mode) => {
    setMode(mode);
    setSelectedTemplate(null);
  };

  // Oberer Rand der installierten App in der Berufsfarbe (User-Wunsch 2026-09-23).
  // Android-Chrome liest die Farbe aus <meta name="theme-color">. Wichtig: Chrome
  // ignoriert setAttribute auf einem BESTEHENDEN Element — das alte Tag muss weg
  // und ein neues angelegt werden, sonst bleibt der Rand auf der Startfarbe.
  useEffect(() => {
    const color = MODE_THEME_COLORS[mode];
    const existing = document.querySelector('meta[name="theme-color"]');
    if (existing && existing.getAttribute('content') === color) return;
    if (existing) existing.remove();
    const meta = document.createElement('meta');
    meta.name = 'theme-color';
    meta.content = color;
    document.head.appendChild(meta);
  }, [mode]);


  const handleGenerate = async (documentType: string) => {
    // Doppelklick/Mehrfachstart verhindern: jeder Lauf zählt serverseitig einen Bericht.
    if (isGenerating) return;
    if (subscriptionStatus !== 'active' && !isAdmin && limitErreicht) {
      setShowPaywall(true);
      return;
    }

    setIsGenerating(true);
    setGeneratedText('');
    setUnbelegteSaetze([]);
    setPruefungFehlgeschlagen(false);

    try {
      const controller = new AbortController();
      const timeoutId = setTimeout(() => controller.abort(), 60000);

      const response = await fetch('/api/generate', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          notes,
          mode,
          documentType,
          clientName,
          template: selectedTemplate ? { id: selectedTemplate.id, content: selectedTemplate.content } : null,
        }),
        signal: controller.signal,
        cache: 'no-store',
      });

      clearTimeout(timeoutId);

      const contentType = response.headers.get('content-type');
      if (!contentType || !contentType.includes('application/json')) {
        const text = await response.text();
        throw new Error(`Server gab kein JSON zurück. Content-Type: ${contentType}. Response: ${text.substring(0, 200)}`);
      }

      const data = await response.json();

      if (response.ok) {
        setGeneratedText(data.result);
        setUnbelegteSaetze(Array.isArray(data.unbelegt) ? data.unbelegt : []);
        setPruefungFehlgeschlagen(data.pruefung === 'fehlgeschlagen');
        setLastDocumentType(documentType);
        
        if (clientName.trim()) {
          saveReport({
            clientName: clientName.trim(),
            date: new Date().toISOString(),
            mode,
            documentType,
            notes,
            generatedReport: data.result,
          });
        }
        
        // Zähler kommt fertig aus der Server-Antwort (genau +1 pro Bericht)
        if (typeof data.reportCount === 'number') {
          setReportCount(data.reportCount);
          localStorage.setItem('reportCount', String(data.reportCount));
        }
        if (typeof data.reportLimit === 'number' && data.reportLimit > 0) {
          setReportLimit(data.reportLimit);
        }
        if (typeof data.limitReached === 'boolean') {
          setLimitErreicht(data.limitReached);
        }
        // Paywall erst, wenn der Server das Limit als erreicht meldet
        if (data.limitReached) {
          setTimeout(() => setShowPaywall(true), 2000);
        }
      } else if (response.status === 403 && data.limitReached) {
        // Server hat das Limit durchgesetzt — das ist die Wahrheit, nicht die Client-Zahl
        setLimitErreicht(true);
        setShowPaywall(true);
      } else {
        alert(`Fehler: ${data.error}`);
      }
    } catch (error: any) {
      if (error.name === 'AbortError') {
        alert('Timeout: Die Anfrage hat zu lange gedauert.');
      } else {
        alert(`Netzwerkfehler: ${error.message || 'Bitte versuchen Sie es erneut.'}`);
      }
    } finally {
      setIsGenerating(false);
    }
  };

  const handleCopyText = async () => {
    try {
      await navigator.clipboard.writeText(generatedText);
      setCopySuccess(true);
      setTimeout(() => setCopySuccess(false), 2000);
    } catch (error) {
      alert('Kopieren fehlgeschlagen');
    }
  };

  const handleDownloadPDF = () => {
    const doc = new jsPDF();
    const pageWidth = doc.internal.pageSize.getWidth();
    const pageHeight = doc.internal.pageSize.getHeight();
    const margin = 20;
    const maxWidth = pageWidth - 2 * margin;

    const now = new Date();
    const dateStr = now.toLocaleDateString('de-DE', {
      day: '2-digit',
      month: '2-digit',
      year: 'numeric'
    });

    // Logo im PDF (Base64 - muss noch konvertiert werden, für jetzt nur Platzhalter)
    doc.setFontSize(10);
    doc.setTextColor(100, 100, 100);
    doc.text('HEP-QuickWrite', margin, 15);
    doc.text(dateStr, pageWidth - margin, 15, { align: 'right' });

    doc.setFontSize(16);
    doc.setTextColor(0, 0, 0);
    const title = lastDocumentType || 'Dokumentation';
    doc.text(title, margin, 30);

    doc.setDrawColor(200, 200, 200);
    doc.line(margin, 35, pageWidth - margin, 35);

    doc.setFontSize(11);
    doc.setTextColor(40, 40, 40);
    
    const lines = doc.splitTextToSize(generatedText, maxWidth);
    
    let y = 45;
    const lineHeight = 7;

    lines.forEach((line: string) => {
      if (y + lineHeight > pageHeight - margin) {
        doc.addPage();
        y = margin;
      }
      doc.text(line, margin, y);
      y += lineHeight;
    });

    const timestamp = now.toISOString().split('T')[0];
    const filename = `Bericht_${timestamp}.pdf`;
    doc.save(filename);
  };

  if (!isLoaded) {
    return (
      <div className="min-h-screen bg-gradient-to-br from-blue-50 to-indigo-100 flex items-center justify-center">
        <div className="text-center">
          <Loader2 className="w-12 h-12 animate-spin text-indigo-600 mx-auto mb-4" />
          <p className="text-gray-600">Lädt...</p>
        </div>
      </div>
    );
  }

  // Login-Screen für nicht-eingeloggte User
  if (!user) {
    return (
      <div className={`min-h-screen transition-colors duration-300 ${
        theme === 'light' 
          ? 'bg-gradient-to-br from-blue-50 to-indigo-100' 
          : 'bg-gradient-to-br from-gray-900 to-gray-800'
      }`}>
        {/* Header mit Theme-Toggle */}
        <header className={`shadow-sm border-b transition-colors duration-300 ${
          theme === 'light' 
            ? 'bg-white border-gray-200' 
            : 'bg-gray-800 border-gray-700'
        }`}>
          <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-4">
            <div className="flex items-center justify-between">
              <h1 className={`text-2xl font-bold ${
                theme === 'light' ? 'text-indigo-600' : 'text-indigo-400'
              }`}>HEP-QuickWrite</h1>
              <button
                onClick={toggleTheme}
                className={`p-2 rounded-lg transition-all ${
                  theme === 'light'
                    ? 'bg-gray-100 hover:bg-gray-200 text-gray-700'
                    : 'bg-gray-700 hover:bg-gray-600 text-yellow-300'
                }`}
              >
                {theme === 'light' ? <Moon className="w-5 h-5" /> : <Sun className="w-5 h-5" />}
              </button>
            </div>
          </div>
        </header>

        {/* Login-Screen Content */}
        <div className="max-w-4xl mx-auto px-4 py-12">
          <div className={`rounded-2xl shadow-2xl p-8 md:p-12 ${
            theme === 'light' ? 'bg-white' : 'bg-gray-800'
          }`}>
            {/* Hero */}
            <div className="text-center mb-10">
              <h2 className={`text-4xl font-bold mb-4 ${
                theme === 'light' ? 'text-gray-900' : 'text-gray-100'
              }`}>
                Willkommen bei HEP-QuickWrite! 👋
              </h2>
              <p className={`text-xl ${
                theme === 'light' ? 'text-gray-600' : 'text-gray-300'
              }`}>
                KI-gestützte Fachberichte für Heilerziehungspflege und Erzieher
              </p>
            </div>

            {/* Vorteile */}
            <div className="grid md:grid-cols-2 gap-6 mb-10">
              <div className={`p-6 rounded-lg ${
                theme === 'light' ? 'bg-green-50' : 'bg-green-900/20'
              }`}>
                <CheckCircle className="w-8 h-8 text-green-600 mb-3" />
                <h3 className={`text-lg font-semibold mb-2 ${
                  theme === 'light' ? 'text-gray-900' : 'text-gray-100'
                }`}>
                  3 kostenlose Berichte
                </h3>
                <p className={`text-sm ${
                  theme === 'light' ? 'text-gray-600' : 'text-gray-400'
                }`}>
                  Nach Registrierung sofort 3 Fachberichte gratis erstellen
                </p>
              </div>

              <div className={`p-6 rounded-lg ${
                theme === 'light' ? 'bg-blue-50' : 'bg-blue-900/20'
              }`}>
                <FileText className="w-8 h-8 text-blue-600 mb-3" />
                <h3 className={`text-lg font-semibold mb-2 ${
                  theme === 'light' ? 'text-gray-900' : 'text-gray-100'
                }`}>
                  ICF-konforme Dokumentation
                </h3>
                <p className={`text-sm ${
                  theme === 'light' ? 'text-gray-600' : 'text-gray-400'
                }`}>
                  Professionelle Berichte nach ICF-Kriterien
                </p>
              </div>

              <div className={`p-6 rounded-lg ${
                theme === 'light' ? 'bg-purple-50' : 'bg-purple-900/20'
              }`}>
                <History className="w-8 h-8 text-purple-600 mb-3" />
                <h3 className={`text-lg font-semibold mb-2 ${
                  theme === 'light' ? 'text-gray-900' : 'text-gray-100'
                }`}>
                  Klienten-Historie
                </h3>
                <p className={`text-sm ${
                  theme === 'light' ? 'text-gray-600' : 'text-gray-400'
                }`}>
                  Alle Berichte zentral gespeichert und jederzeit abrufbar
                </p>
              </div>

              <div className={`p-6 rounded-lg ${
                theme === 'light' ? 'bg-indigo-50' : 'bg-indigo-900/20'
              }`}>
                <Lock className="w-8 h-8 text-indigo-600 mb-3" />
                <h3 className={`text-lg font-semibold mb-2 ${
                  theme === 'light' ? 'text-gray-900' : 'text-gray-100'
                }`}>
                  Datenschutz-konform
                </h3>
                <p className={`text-sm ${
                  theme === 'light' ? 'text-gray-600' : 'text-gray-400'
                }`}>
                  DSGVO-konforme Speicherung deiner Daten
                </p>
              </div>
            </div>

            {/* Trial Info */}
            <div className={`mb-8 p-6 rounded-lg border-2 ${
              theme === 'light' 
                ? 'bg-amber-50 border-amber-200' 
                : 'bg-amber-900/20 border-amber-700'
            }`}>
              <p className={`text-center font-semibold mb-2 ${
                theme === 'light' ? 'text-amber-800' : 'text-amber-300'
              }`}>
                ⚡ Nach den 3 gratis Berichten:
              </p>
              <p className={`text-center text-sm ${
                theme === 'light' ? 'text-amber-700' : 'text-amber-400'
              }`}>
                7 Tage kostenlos testen, dann nur 10€/Monat für unbegrenzte Berichte
              </p>
            </div>

            {/* Login-Buttons */}
            <div className="space-y-4">
              <a 
                href="/sign-in"
                className="block w-full bg-gradient-to-r from-indigo-600 to-purple-600 hover:from-indigo-700 hover:to-purple-700 text-white font-bold py-4 px-6 rounded-lg transition-all transform hover:scale-105 shadow-lg text-center"
              >
                🚀 Jetzt kostenlos anmelden & 3 Berichte gratis erstellen
              </a>

              <p className={`text-center text-sm ${
                theme === 'light' ? 'text-gray-500' : 'text-gray-400'
              }`}>
                Anmeldung mit Google, E-Mail oder anderen Diensten möglich
              </p>

              <p className={`text-center text-xs ${
                theme === 'light' ? 'text-gray-400' : 'text-gray-500'
              }`}>
                Bereits registriert? <a href="/sign-in" className="underline hover:text-indigo-600">Hier anmelden</a>
              </p>
            </div>
          </div>

          {/* Footer */}
          <div className="mt-8 text-center">
            <p className={`text-sm ${
              theme === 'light' ? 'text-gray-600' : 'text-gray-400'
            }`}>
              <a href="/impressum" className="hover:underline">Impressum</a>
              {' • '}
              <a href="/agb" className="hover:underline">AGB</a>
              {' • '}
              <a href="/datenschutz" className="hover:underline">Datenschutz</a>
            </p>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className={`min-h-screen transition-colors duration-300 ${
      theme === 'light' 
        ? 'bg-gradient-to-br from-blue-50 to-indigo-100' 
        : 'bg-gradient-to-br from-gray-900 to-gray-800'
    }`}>
      <header className={`shadow-sm border-b transition-colors duration-300 ${
        theme === 'light' 
          ? 'bg-white border-gray-200' 
          : 'bg-gray-800 border-gray-700'
      }`}>
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-4">
          <div className="flex items-center justify-between gap-2">
            {/* Logo */}
            <div className="flex items-center gap-3 cursor-pointer" onClick={() => router.push('/')}>
              <h1 className={`hidden sm:block text-2xl font-bold ${
                theme === 'light' ? 'text-indigo-600' : 'text-indigo-400'
              }`}>HEP-QuickWrite</h1>
            </div>
            
            <div className="flex items-center gap-1 sm:gap-4 flex-wrap justify-end">
              {user && (
                <span className={`hidden sm:block text-sm ${
                  theme === 'light' ? 'text-gray-600' : 'text-gray-300'
                }`}>
                  Hallo, {user.firstName || user.emailAddresses[0].emailAddress.split('@')[0]}
                </span>
              )}

              <button
                onClick={toggleTheme}
                aria-label="Thema umschalten"
                className={`h-11 w-11 flex items-center justify-center rounded-lg transition-all ${
                  theme === 'light'
                    ? 'bg-gray-100 hover:bg-gray-200 text-gray-700'
                    : 'bg-gray-700 hover:bg-gray-600 text-yellow-300'
                }`}
              >
                {theme === 'light' ? <Moon className="w-5 h-5" /> : <Sun className="w-5 h-5" />}
              </button>
              
              {subscriptionStatus !== 'active' && (
                <>
                  <span className={`text-xs sm:text-sm font-medium whitespace-nowrap ${
                    reportCount >= FREE_REPORT_LIMIT 
                      ? 'text-red-600' 
                      : reportCount >= 2 
                      ? 'text-orange-600' 
                      : theme === 'light' ? 'text-gray-600' : 'text-gray-300'
                  }`}>
                    <span className="hidden sm:inline">Gratis-Berichte: </span>
                    {Math.max(0, FREE_REPORT_LIMIT - reportCount)}/{FREE_REPORT_LIMIT}
                  </span>
                  <button
                    onClick={async () => {
                      if (!user) return;
                      if (istApp) { setShowPaywall(true); return; }
                      try {
                        const response = await fetch('/api/create-checkout', {
                          method: 'POST',
                          headers: { 'Content-Type': 'application/json' },
                          body: JSON.stringify({
                            userId: user.id,
                            userEmail: user.primaryEmailAddress?.emailAddress || user.emailAddresses[0].emailAddress,
                          }),
                        });
                        
                        const data = await response.json();
                        
                        if (data.url) {
                          window.location.href = data.url;
                        } else {
                          alert('Fehler: ' + (data.error || 'Unbekannter Fehler'));
                        }
                      } catch (error) {
                        alert('Fehler beim Öffnen des Checkout.');
                      }
                    }}
                    className="bg-gradient-to-r from-indigo-600 to-purple-600 hover:from-indigo-700 hover:to-purple-700 text-white text-xs sm:text-sm font-bold px-3 sm:px-4 h-11 flex items-center rounded-lg transition-all transform hover:scale-105 shadow-md whitespace-nowrap"
                  >
                    <span className="hidden sm:inline">⚡ Upgrade auf Pro</span>
                    <span className="sm:hidden">⚡ Pro</span>
                  </button>
                </>
              )}

              {subscriptionStatus === 'active' ? (
                <span className="hidden sm:flex items-center gap-2 text-green-600 text-sm font-medium whitespace-nowrap">
                  <CheckCircle className="w-5 h-5" />
                  <span>Abo aktiv</span>
                </span>
              ) : (
                <span className="hidden sm:flex items-center gap-2 text-orange-600 text-sm font-medium whitespace-nowrap">
                  <Lock className="w-5 h-5" />
                  <span>Gratis-Version</span>
                </span>
              )}

              {/* Updates + Admin: ab sm als Button, mobil im "…"-Menü (spart Platz für 44px-Tap-Ziele) */}
              <button
                onClick={() => router.push('/changelog')}
                className={`hidden sm:flex px-4 py-2 rounded-lg transition-colors text-sm font-medium items-center gap-2 ${
                  theme === 'light'
                    ? 'bg-gray-100 text-gray-700 hover:bg-gray-200'
                    : 'bg-gray-700 text-gray-200 hover:bg-gray-600'
                }`}
              >
                <Rocket className="w-4 h-4" />
                <span>Updates</span>
              </button>

              <button
                onClick={() => router.push('/historie')}
                aria-label="Historie"
                className={`h-11 w-11 sm:w-auto sm:px-4 flex items-center justify-center sm:justify-start gap-2 rounded-lg transition-colors text-sm font-medium ${
                  theme === 'light'
                    ? 'bg-gray-100 text-gray-700 hover:bg-gray-200'
                    : 'bg-gray-700 text-gray-200 hover:bg-gray-600'
                }`}
              >
                <History className="w-5 h-5 sm:w-4 sm:h-4" />
                <span className="hidden sm:inline">Historie</span>
              </button>

              <button
                onClick={() => setShowSupport(true)}
                aria-label="Support"
                className={`h-11 w-11 sm:w-auto sm:px-4 flex items-center justify-center sm:justify-start gap-2 rounded-lg transition-colors text-sm font-medium ${
                  theme === 'light'
                    ? 'bg-gray-100 text-gray-700 hover:bg-gray-200'
                    : 'bg-gray-700 text-gray-200 hover:bg-gray-600'
                }`}
              >
                <Headphones className="w-5 h-5 sm:w-4 sm:h-4" />
                <span className="hidden sm:inline">Support</span>
              </button>

              {isAdmin && (
                <a
                  href="/admin"
                  className="hidden sm:flex px-4 py-2 bg-indigo-600 text-white rounded-lg hover:bg-indigo-700 transition-colors text-sm font-medium items-center gap-2"
                >
                  <span>📊</span>
                  <span>Admin</span>
                </a>
              )}

              {/* Mobile-Menü für die selteneren Ziele */}
              <div className="relative sm:hidden">
                <button
                  onClick={() => setShowMore(v => !v)}
                  aria-label="Mehr Optionen"
                  aria-expanded={showMore}
                  className={`h-11 w-11 flex items-center justify-center rounded-lg transition-colors ${
                    theme === 'light'
                      ? 'bg-gray-100 text-gray-700 hover:bg-gray-200'
                      : 'bg-gray-700 text-gray-200 hover:bg-gray-600'
                  }`}
                >
                  <MoreHorizontal className="w-5 h-5" />
                </button>
                {showMore && (
                  <>
                    <div className="fixed inset-0 z-40" onClick={() => setShowMore(false)} />
                    <div className={`absolute right-0 mt-2 w-56 rounded-lg shadow-xl border z-50 overflow-hidden ${
                      theme === 'light' ? 'bg-white border-gray-200' : 'bg-gray-800 border-gray-700'
                    }`}>
                      <button
                        onClick={() => { setShowMore(false); router.push('/changelog'); }}
                        className={`w-full min-h-11 px-4 flex items-center gap-3 text-sm ${
                          theme === 'light' ? 'text-gray-700 hover:bg-gray-100' : 'text-gray-200 hover:bg-gray-700'
                        }`}
                      >
                        <Rocket className="w-5 h-5" /> Updates &amp; Neuigkeiten
                      </button>
                      <button
                        onClick={() => { setShowMore(false); router.push('/historie'); }}
                        className={`w-full min-h-11 px-4 flex items-center gap-3 text-sm ${
                          theme === 'light' ? 'text-gray-700 hover:bg-gray-100' : 'text-gray-200 hover:bg-gray-700'
                        }`}
                      >
                        <History className="w-5 h-5" /> Klienten-Historie
                      </button>
                      {isAdmin && (
                        <a
                          href="/admin"
                          className={`w-full min-h-11 px-4 flex items-center gap-3 text-sm ${
                            theme === 'light' ? 'text-gray-700 hover:bg-gray-100' : 'text-gray-200 hover:bg-gray-700'
                          }`}
                        >
                          <span className="text-lg">📊</span> Admin-Bereich
                        </a>
                      )}
                      <button
                        onClick={() => { setShowMore(false); setShowSupport(true); }}
                        className={`w-full min-h-11 px-4 flex items-center gap-3 text-sm ${
                          theme === 'light' ? 'text-gray-700 hover:bg-gray-100' : 'text-gray-200 hover:bg-gray-700'
                        }`}
                      >
                        <Headphones className="w-5 h-5" /> Support &amp; Kontakt
                      </button>
                      <button
                        onClick={() => { setShowMore(false); router.push('/konto-loeschen'); }}
                        className={`w-full min-h-11 px-4 flex items-center gap-3 text-sm ${
                          theme === 'light' ? 'text-gray-700 hover:bg-gray-100' : 'text-gray-200 hover:bg-gray-700'
                        }`}
                      >
                        <Trash2 className="w-5 h-5" /> Konto löschen
                      </button>
                    </div>
                  </>
                )}
              </div>

              <UserButton 
                afterSignOutUrl="/"
                appearance={{
                  elements: {
                    avatarBox: "w-11 h-11 sm:w-10 sm:h-10"
                  }
                }}
              />
            </div>
          </div>
        </div>
      </header>

      <main className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-8">
        <div className={`rounded-lg shadow-md p-6 mb-6 transition-colors duration-300 ${
          theme === 'light' ? 'bg-white' : 'bg-gray-800'
        }`}>
          <h2 className={`text-lg font-semibold mb-4 ${
            theme === 'light' ? 'text-gray-800' : 'text-gray-100'
          }`}>Berufsgruppe wählen</h2>
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-3">
            <button
              onClick={() => changeMode('altenpflege')}
              className={`py-3 px-4 rounded-lg font-medium leading-tight transition-all break-words min-w-0 ${
                mode === 'altenpflege'
                  ? 'bg-rose-600 text-white shadow-lg'
                  : theme === 'light'
                  ? 'bg-gray-100 text-gray-700 hover:bg-gray-200'
                  : 'bg-gray-600 text-gray-200 hover:bg-gray-500 border border-gray-500'
              }`}
            >
              Altenpfleger:in
            </button>
            <button
              onClick={() => changeMode('ambulant')}
              className={`py-3 px-4 rounded-lg font-medium leading-tight transition-all break-words min-w-0 ${
                mode === 'ambulant'
                  ? 'bg-cyan-600 text-white shadow-lg'
                  : theme === 'light'
                  ? 'bg-gray-100 text-gray-700 hover:bg-gray-200'
                  : 'bg-gray-600 text-gray-200 hover:bg-gray-500 border border-gray-500'
              }`}
            >
              Ambulante Pflegefachkraft
            </button>
            <button
              onClick={() => changeMode('arbeitserziehung')}
              className={`py-3 px-4 rounded-lg font-medium leading-tight transition-all break-words min-w-0 ${
                mode === 'arbeitserziehung'
                  ? 'bg-orange-600 text-white shadow-lg'
                  : theme === 'light'
                  ? 'bg-gray-100 text-gray-700 hover:bg-gray-200'
                  : 'bg-gray-600 text-gray-200 hover:bg-gray-500 border border-gray-500'
              }`}
            >
              Arbeitserzieher:in
            </button>
            <button
              onClick={() => changeMode('cm_hep')}
              className={`py-3 px-4 rounded-lg font-medium leading-tight transition-all break-words min-w-0 ${
                mode === 'cm_hep'
                  ? 'bg-teal-600 text-white shadow-lg'
                  : theme === 'light'
                  ? 'bg-gray-100 text-gray-700 hover:bg-gray-200'
                  : 'bg-gray-600 text-gray-200 hover:bg-gray-500 border border-gray-500'
              }`}
            >
              Case Manager:in
            </button>
            <button
              onClick={() => changeMode('ergotherapie')}
              className={`py-3 px-4 rounded-lg font-medium leading-tight transition-all break-words min-w-0 ${
                mode === 'ergotherapie'
                  ? 'bg-violet-600 text-white shadow-lg'
                  : theme === 'light'
                  ? 'bg-gray-100 text-gray-700 hover:bg-gray-200'
                  : 'bg-gray-600 text-gray-200 hover:bg-gray-500 border border-gray-500'
              }`}
            >
              Ergotherapeut:in
            </button>
            <button
              onClick={() => changeMode('ergo')}
              className={`py-3 px-4 rounded-lg font-medium leading-tight transition-all break-words min-w-0 ${
                mode === 'ergo'
                  ? 'bg-fuchsia-600 text-white shadow-lg'
                  : theme === 'light'
                  ? 'bg-gray-100 text-gray-700 hover:bg-gray-200'
                  : 'bg-gray-600 text-gray-200 hover:bg-gray-500 border border-gray-500'
              }`}
            >
              Erzieher:in
            </button>
            <button
              onClick={() => changeMode('krankenpflege')}
              className={`py-3 px-4 rounded-lg font-medium leading-tight transition-all break-words min-w-0 ${
                mode === 'krankenpflege'
                  ? 'bg-blue-600 text-white shadow-lg'
                  : theme === 'light'
                  ? 'bg-gray-100 text-gray-700 hover:bg-gray-200'
                  : 'bg-gray-600 text-gray-200 hover:bg-gray-500 border border-gray-500'
              }`}
            >
              Gesundheits- und Krankenpfleger:in
            </button>
            <button
              onClick={() => changeMode('hep')}
              className={`py-3 px-4 rounded-lg font-medium leading-tight transition-all break-words min-w-0 ${
                mode === 'hep'
                  ? 'bg-indigo-600 text-white shadow-lg'
                  : theme === 'light'
                  ? 'bg-gray-100 text-gray-700 hover:bg-gray-200'
                  : 'bg-gray-600 text-gray-200 hover:bg-gray-500 border border-gray-500'
              }`}
            >
              Heilerziehungspfleger:in
            </button>
            <button
              onClick={() => changeMode('heilpaedagogik')}
              className={`py-3 px-4 rounded-lg font-medium leading-tight transition-all break-words min-w-0 ${
                mode === 'heilpaedagogik'
                  ? 'bg-lime-600 text-white shadow-lg'
                  : theme === 'light'
                  ? 'bg-gray-100 text-gray-700 hover:bg-gray-200'
                  : 'bg-gray-600 text-gray-200 hover:bg-gray-500 border border-gray-500'
              }`}
            >
              Heilpädagoge:in
            </button>
            <button
              onClick={() => changeMode('logopaedie')}
              className={`py-3 px-4 rounded-lg font-medium leading-tight transition-all break-words min-w-0 ${
                mode === 'logopaedie'
                  ? 'bg-amber-600 text-white shadow-lg'
                  : theme === 'light'
                  ? 'bg-gray-100 text-gray-700 hover:bg-gray-200'
                  : 'bg-gray-600 text-gray-200 hover:bg-gray-500 border border-gray-500'
              }`}
            >
              Logopäde:in
            </button>
            <button
              onClick={() => changeMode('physio')}
              className={`py-3 px-4 rounded-lg font-medium leading-tight transition-all break-words min-w-0 ${
                mode === 'physio'
                  ? 'bg-sky-600 text-white shadow-lg'
                  : theme === 'light'
                  ? 'bg-gray-100 text-gray-700 hover:bg-gray-200'
                  : 'bg-gray-600 text-gray-200 hover:bg-gray-500 border border-gray-500'
              }`}
            >
              Physiotherapeut:in
            </button>
            <button
              onClick={() => changeMode('sozialpaedagogik')}
              className={`py-3 px-4 rounded-lg font-medium leading-tight transition-all break-words min-w-0 ${
                mode === 'sozialpaedagogik'
                  ? 'bg-emerald-600 text-white shadow-lg'
                  : theme === 'light'
                  ? 'bg-gray-100 text-gray-700 hover:bg-gray-200'
                  : 'bg-gray-600 text-gray-200 hover:bg-gray-500 border border-gray-500'
              }`}
            >
              Sozialpädagoge:in
            </button>
          </div>
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
          <div className={`rounded-lg shadow-md p-6 transition-colors duration-300 ${
            theme === 'light' ? 'bg-white' : 'bg-gray-800'
          }`}>
            <div className="flex flex-wrap items-center justify-between gap-2 mb-4">
              <label htmlFor="notes" className={`text-lg font-semibold ${
                theme === 'light' ? 'text-gray-800' : 'text-gray-100'
              }`}>
                Tägliche Notizen
              </label>
              
              <div className="relative">
                <button
                  onClick={() => setShowTemplates(!showTemplates)}
                  className={`flex items-center gap-2 px-4 min-h-11 rounded-lg font-medium transition-all ${
                    theme === 'light'
                      ? 'bg-indigo-100 text-indigo-700 hover:bg-indigo-200'
                      : 'bg-indigo-900 text-indigo-200 hover:bg-indigo-800'
                  }`}
                >
                  <FileText className="w-4 h-4" />
                  Vorlagen
                  <ChevronDown className={`w-4 h-4 transition-transform ${showTemplates ? 'rotate-180' : ''}`} />
                </button>

                {showTemplates && (
                  <>
                    <div 
                      className="fixed inset-0 z-10" 
                      onClick={() => setShowTemplates(false)}
                    />
                    
                    <div className={`absolute right-0 mt-2 w-80 max-h-96 overflow-y-auto rounded-lg shadow-xl z-20 ${
                      theme === 'light' ? 'bg-white border border-gray-200' : 'bg-gray-700 border border-gray-600'
                    }`}>
                      {['standard', 'notfall', 'entwicklung'].map(category => {
                        const templates = getTemplatesByCategory(mode, category);
                        if (templates.length === 0) return null;
                        
                        const categoryNames: Record<string, string> = {
                          standard: 'Standard',
                          notfall: 'Notfall',
                          entwicklung: 'Entwicklung',
                        };
                        
                        return (
                          <div key={category} className="p-2">
                            <div className={`px-3 py-2 text-xs font-semibold uppercase ${
                              theme === 'light' ? 'text-gray-500' : 'text-gray-400'
                            }`}>
                              {categoryNames[category]}
                            </div>
                            {templates.map(template => (
                              <button
                                key={template.id}
                                onClick={() => selectTemplate(template)}
                                className={`w-full text-left px-3 py-2 rounded text-sm transition-colors ${
                                  selectedTemplate?.id === template.id
                                    ? 'bg-indigo-600 text-white'
                                    : theme === 'light'
                                    ? 'hover:bg-indigo-50 text-gray-700'
                                    : 'hover:bg-gray-600 text-gray-200'
                                }`}
                              >
                                {template.name}
                              </button>
                            ))}
                          </div>
                        );
                      })}
                    </div>
                  </>
                )}
              </div>

              {/* Kamera und Galerie getrennt: ohne capture-Attribut oeffnen manche
                  Android-Geraete direkt nur die Galerie, mit capture nur die Kamera. */}
              <button
                type="button"
                onClick={() => fotoKameraRef.current?.click()}
                disabled={ocrLaeuft}
                title="Notiz mit der Kamera aufnehmen"
                className={`flex items-center gap-2 px-4 min-h-11 rounded-lg font-medium transition-all ${
                  ocrLaeuft
                    ? 'bg-gray-200 text-gray-500 cursor-wait'
                    : theme === 'light'
                    ? 'bg-teal-100 text-teal-800 hover:bg-teal-200'
                    : 'bg-teal-900 text-teal-200 hover:bg-teal-800'
                }`}
              >
                {ocrLaeuft ? <Loader2 className="w-4 h-4 animate-spin" /> : <Camera className="w-4 h-4" />}
                {ocrLaeuft ? 'Liest …' : 'Notiz-Foto'}
              </button>
              <button
                type="button"
                onClick={() => fotoGalerieRef.current?.click()}
                disabled={ocrLaeuft}
                title="Bild aus der Galerie wählen"
                className={`flex items-center gap-2 px-4 min-h-11 rounded-lg font-medium transition-all ${
                  ocrLaeuft
                    ? 'bg-gray-200 text-gray-500 cursor-wait'
                    : theme === 'light'
                    ? 'bg-teal-50 text-teal-800 hover:bg-teal-100'
                    : 'bg-teal-950 text-teal-200 hover:bg-teal-900'
                }`}
              >
                <ImageIcon className="w-4 h-4" />
                Galerie
              </button>
              <input
                ref={fotoKameraRef}
                type="file"
                accept="image/*"
                capture="environment"
                className="hidden"
                onChange={(e) => handleNotizFoto(e.target.files?.[0])}
              />
              <input
                ref={fotoGalerieRef}
                type="file"
                accept="image/*"
                className="hidden"
                onChange={(e) => handleNotizFoto(e.target.files?.[0])}
              />
            </div>

            {ocrMeldung && (
              <p className={`text-xs mb-3 ${
                ocrLaeuft ? (theme === 'light' ? 'text-gray-500' : 'text-gray-400') : 'text-teal-700'
              }`}>
                {ocrMeldung} <span className="opacity-70">(Foto wird nur zur Erkennung gesendet und nicht gespeichert)</span>
              </p>
            )}
            
            <div className="mb-4">
              <input
                type="text"
                value={clientName}
                onChange={(e) => setClientName(e.target.value)}
                placeholder="Klienten-Name (optional, für Historie)"
                className={`w-full px-4 py-2 border-2 rounded-lg focus:ring-2 transition-all ${
                  theme === 'light'
                    ? 'bg-white border-gray-300 focus:border-indigo-500 focus:ring-indigo-200 text-gray-900 placeholder-gray-400'
                    : 'bg-gray-700 border-gray-600 focus:border-indigo-400 focus:ring-indigo-900 text-gray-100 placeholder-gray-400'
                }`}
              />
              <p className={`mt-1.5 text-xs flex items-start gap-1.5 ${
                theme === 'light' ? 'text-amber-700' : 'text-amber-400'
              }`}>
                <Info className="w-3.5 h-3.5 mt-0.5 flex-shrink-0" />
                <span>Datenschutz-Hinweis: Bei Bedenken keine vollständigen Namen verwenden — Kürzel oder Fantasienamen genügen.</span>
              </p>
            </div>
            
            <textarea
              id="notes"
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              placeholder={
                mode === 'hep'
                  ? 'Geben Sie hier Ihre täglichen Beobachtungen als Heilerziehungspfleger:in ein...'
                  : mode === 'physio'
                  ? 'Geben Sie hier Ihre physiotherapeutischen Beobachtungen ein (Mobilität, Schmerz, Übungen)...'
                  : mode === 'ergotherapie'
                  ? 'Geben Sie hier Ihre ergotherapeutischen Beobachtungen ein (Alltagsaktivitäten, Feinmotorik)...'
                  : mode === 'ambulant'
                  ? 'Geben Sie hier Ihre Beobachtungen als Ambulante Pflegefachkraft ein (AEDL, Maßnahmen, Risiken)...'
                  : mode === 'cm_hep'
                  ? 'Geben Sie hier Ihre Notizen als Case Manager:in ein (Klärung, Bedarfe, Ziele, Netzwerk)...'
                  : mode === 'sozialpaedagogik'
                  ? 'Geben Sie hier Ihre Notizen als Sozialpädagoge:in ein (Situation, Ressourcen, Ziele, Maßnahmen)...'
                  : mode === 'heilpaedagogik'
                  ? 'Geben Sie hier Ihre Notizen als Heilpädagoge:in ein (Entwicklungsbeobachtung, Förderbedarf)...'
                  : mode === 'arbeitserziehung'
                  ? 'Geben Sie hier Ihre Notizen als Arbeitserzieher:in ein (Arbeitsverhalten, Fortschritte, Ziele)...'
                  : mode === 'krankenpflege'
                  ? 'Geben Sie hier Ihre Notizen als Gesundheits- und Krankenpfleger:in ein (Pflegeprozess, Beobachtung, Maßnahmen)...'
                  : 'Notieren Sie Ihre pädagogischen Beobachtungen...'
              }
              className={`w-full h-64 p-4 border-2 rounded-lg focus:ring-2 transition-all resize-none ${
                theme === 'light'
                  ? 'bg-white border-gray-300 focus:border-indigo-500 focus:ring-indigo-200 text-gray-900 placeholder-gray-400'
                  : 'bg-gray-700 border-gray-600 focus:border-indigo-400 focus:ring-indigo-900 text-gray-100 placeholder-gray-400'
              }`}
            />
            <p className={`mt-2 text-sm ${
              theme === 'light' ? 'text-gray-500' : 'text-gray-400'
            }`}>{notes.length} Zeichen</p>
            <p className={`mt-1 text-xs flex items-start gap-1.5 ${
              theme === 'light' ? 'text-amber-700' : 'text-amber-400'
            }`}>
              <Info className="w-3.5 h-3.5 mt-0.5 flex-shrink-0" />
              <span>Der Bericht ist ein KI-Entwurf – bitte vor Verwendung sorgfältig gegenlesen. KI-generierte Texte können Fehler enthalten und ersetzen nicht Ihre fachliche Beurteilung. Keine vollständigen Namen verwenden, wenn Sie sich unsicher sind.</span>
            </p>
            {selectedTemplate && (
              <div className={`mt-3 flex items-center justify-between gap-3 px-3 py-2 rounded-lg border ${
                theme === 'light'
                  ? 'bg-indigo-50 border-indigo-200'
                  : 'bg-indigo-900/40 border-indigo-700'
              }`}>
                <div className="flex items-center gap-2">
                  <CheckCircle className={`w-4 h-4 ${theme === 'light' ? 'text-indigo-600' : 'text-indigo-300'}`} />
                  <span className={`text-sm font-medium ${theme === 'light' ? 'text-indigo-800' : 'text-indigo-200'}`}>
                    Vorlage: {selectedTemplate.name}
                  </span>
                </div>
                <button
                  onClick={() => setSelectedTemplate(null)}
                  className={`text-sm font-medium hover:underline ${
                    theme === 'light' ? 'text-indigo-600' : 'text-indigo-300'
                  }`}
                >
                  Entfernen
                </button>
              </div>
            )}
          </div>

          <div className={`rounded-lg shadow-md p-6 transition-colors duration-300 ${
            theme === 'light' ? 'bg-white' : 'bg-gray-800'
          }`}>
            <h3 className={`text-lg font-semibold mb-4 ${
              theme === 'light' ? 'text-gray-800' : 'text-gray-100'
            }`}>Dokument erstellen</h3>
            <button
              onClick={() => {
                if (!notes.trim() || !selectedTemplate) return;
                if (subscriptionStatus !== 'active' && !isAdmin && limitErreicht) {
                  setShowPaywall(true); // Paywall öffnen, wenn der Server das Limit meldet
                  return;
                }
                handleGenerate(selectedTemplate.documentType);
              }}
              disabled={!notes.trim() || !selectedTemplate || isGenerating}
              className={`w-full py-4 px-6 rounded-lg font-medium transition-all flex items-center justify-center gap-2 ${
                notes.trim() && selectedTemplate && !isGenerating
                  ? (!limitErreicht && (subscriptionStatus === 'active' || !isAdmin))
                    ? 'bg-indigo-600 hover:bg-indigo-700 text-white shadow-md hover:shadow-lg'
                    : 'bg-indigo-600 text-white shadow-md hover:shadow-lg cursor-pointer'
                  : theme === 'light'
                  ? 'bg-gray-300 text-gray-500 cursor-not-allowed'
                  : 'bg-gray-600 text-gray-300 cursor-not-allowed'
              }`}
            >
              {!selectedTemplate && 'Vorlage wählen, um Bericht zu erstellen'}
              {selectedTemplate && !notes.trim() && 'Notizen eingeben, um Bericht zu erstellen'}
              {selectedTemplate && notes.trim() && (
                <>Bericht generieren ({selectedTemplate.name})</>
              )}
            </button>

            {limitErreicht && (
              <div className={`mt-6 p-4 border rounded-lg ${
                theme === 'light'
                  ? 'bg-amber-50 border-amber-200'
                  : 'bg-amber-900/20 border-amber-700'
              }`}>
                <p className={`text-sm font-medium ${
                  theme === 'light' ? 'text-amber-800' : 'text-amber-200'
                }`}>
                  ⚡ Du hast deine {FREE_REPORT_LIMIT} kostenlosen Berichte erstellt! Klicke auf einen Button für Pro-Upgrade.
                </p>
              </div>
            )}
          </div>
        </div>

        {(isGenerating || generatedText) && (
          <div className={`mt-6 rounded-lg shadow-md p-6 transition-colors duration-300 ${
            theme === 'light' ? 'bg-white' : 'bg-gray-800'
          }`}>
            <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between mb-4">
              <h3 className={`text-lg font-semibold ${
                theme === 'light' ? 'text-gray-800' : 'text-gray-100'
              }`}>
                Generierter Bericht
              </h3>
              {generatedText && !isGenerating && (
                <div className="flex flex-wrap gap-3">
                  <button
                    onClick={handleCopyText}
                    className={`flex items-center gap-2 px-4 py-2 rounded-lg font-medium transition-all ${
                      copySuccess
                        ? 'bg-green-600 text-white'
                        : theme === 'light'
                        ? 'bg-indigo-600 hover:bg-indigo-700 text-white'
                        : 'bg-indigo-500 hover:bg-indigo-600 text-white'
                    }`}
                  >
                    <Copy className="w-4 h-4" />
                    {copySuccess ? 'Kopiert!' : 'Text kopieren'}
                  </button>
                  
                  <button
                    onClick={handleDownloadPDF}
                    className={`flex items-center gap-2 px-4 py-2 rounded-lg font-medium transition-all ${
                      theme === 'light'
                        ? 'bg-teal-600 hover:bg-teal-700 text-white'
                        : 'bg-teal-500 hover:bg-teal-600 text-white'
                    }`}
                  >
                    <Download className="w-4 h-4" />
                    Als PDF herunterladen
                  </button>
                </div>
              )}
            </div>

            {!isGenerating && generatedText && (unbelegteSaetze.length > 0 || pruefungFehlgeschlagen) && (
              <div className={`mb-4 rounded-lg border-l-4 p-4 text-sm ${
                theme === 'light'
                  ? 'border-amber-500 bg-amber-50 text-amber-900'
                  : 'border-amber-400 bg-amber-900/40 text-amber-100'
              }`}>
                {unbelegteSaetze.length > 0 ? (
                  <>
                    <p className="font-semibold mb-2">
                      ⚠️ Bitte prüfen: {unbelegteSaetze.length === 1
                        ? 'dieser Satz ist'
                        : `diese ${unbelegteSaetze.length} Sätze sind`} nicht durch deine Notizen gedeckt
                    </p>
                    <ul className="list-disc pl-5 space-y-1">
                      {unbelegteSaetze.map((satz, i) => (
                        <li key={i}>{satz}</li>
                      ))}
                    </ul>
                    <p className="mt-2">
                      Bitte streichen oder durch die tatsächliche Beobachtung ersetzen, bevor der Bericht in die Dokumentation geht.
                    </p>
                  </>
                ) : (
                  <p>
                    ⚠️ Die automatische Prüfung auf erfundene Angaben konnte nicht laufen. Bitte den Bericht selbst gegen die Notizen gegenlesen.
                  </p>
                )}
              </div>
            )}

            {isGenerating ? (
              <div className="flex items-center justify-center py-12">
                <div className="text-center">
                  <Loader2 className={`w-12 h-12 animate-spin mx-auto mb-4 ${
                    theme === 'light' ? 'text-indigo-600' : 'text-indigo-400'
                  }`} />
                  <p className={theme === 'light' ? 'text-gray-600' : 'text-gray-300'}>
                    Bericht wird generiert...
                  </p>
                </div>
              </div>
            ) : (
              <div className={`p-4 rounded-lg font-serif leading-relaxed ${
                theme === 'light'
                  ? 'bg-gray-50 text-gray-800'
                  : 'bg-gray-700 text-gray-100'
              }`}>
                <ReactMarkdown>{generatedText}</ReactMarkdown>
              </div>
            )}
          </div>
        )}

        <div className={`mt-6 rounded-lg shadow-md p-6 transition-colors duration-300 ${
          theme === 'light' ? 'bg-white' : 'bg-gray-800'
        }`}>
          <h3 className={`text-lg font-semibold mb-3 ${
            theme === 'light' ? 'text-gray-800' : 'text-gray-100'
          }`}>
            {mode === 'hep' ? 'Heilerziehungspfleger:in' : mode === 'ergo' ? 'Erzieher:in' : mode === 'altenpflege' ? 'Altenpfleger:in' : mode === 'logopaedie' ? 'Logopäde:in' : mode === 'physio' ? 'Physiotherapeut:in' : mode === 'ergotherapie' ? 'Ergotherapeut:in' : mode === 'ambulant' ? 'Ambulante Pflegefachkraft' : mode === 'cm_hep' ? 'Case Manager:in' : mode === 'sozialpaedagogik' ? 'Sozialpädagoge:in' : mode === 'heilpaedagogik' ? 'Heilpädagoge:in' : mode === 'krankenpflege' ? 'Gesundheits- und Krankenpfleger:in' : 'Arbeitserzieher:in'} aktiv
          </h3>
          <p className={theme === 'light' ? 'text-gray-600' : 'text-gray-300'}>
            {mode === 'hep'
              ? 'Ihre Notizen werden für Heilerziehungspflege optimiert: ICF-Kriterien, ressourcenorientierte Sprache und professionelle Dokumentation.'
              : mode === 'ergo'
              ? 'Ihre Notizen werden für die Erzieher:in optimiert: Fokus auf ganzheitliche Entwicklung, Beobachtung und erzieherische Ziele.'
              : mode === 'altenpflege'
              ? 'Ihre Notizen werden für die Altenpflege optimiert: Pflegeprozess, AEDL-Struktur, Ressourcen und Risiken.'
              : mode === 'logopaedie'
              ? 'Ihre Notizen werden für die Logopädie optimiert: Befund, Diagnose, Therapieziele und Maßnahmen.'
              : mode === 'physio'
              ? 'Ihre Notizen werden für die Physiotherapie optimiert: Befund, Mobilität, Schmerz, Therapieziele und Maßnahmen.'
              : mode === 'ergotherapie'
              ? 'Ihre Notizen werden für die Ergotherapie optimiert: Befund, Alltagsaktivitäten, Feinmotorik, Therapieziele und Maßnahmen.'
              : mode === 'ambulant'
              ? 'Ihre Notizen werden für die Ambulante Pflegefachkraft optimiert: Pflegeprozess, AEDL, Pflegegrad, erbrachte Maßnahmen und Risiken.'
              : mode === 'sozialpaedagogik'
              ? 'Ihre Notizen werden für die Sozialpädagogik optimiert: Soziale Arbeit nach SGB VIII, Ressourcen, Teilhabe und Sozialraumorientierung.'
              : mode === 'heilpaedagogik'
              ? 'Ihre Notizen werden für die Heilpädagogik optimiert: Entwicklungsförderung, Förderbedarf, ICF, heilpädagogische Ziele und Maßnahmen.'
              : mode === 'arbeitserziehung'
              ? 'Ihre Notizen werden für die Arbeitserziehung optimiert: berufliche Teilhabe nach SGB IX, Arbeitsverhalten, Fortschritte und Qualifikationsziele.'
              : mode === 'krankenpflege'
              ? 'Ihre Notizen werden für die Gesundheits- und Krankenpflege optimiert: Pflegeprozess, Pflegediagnose, klinische Beobachtung und Maßnahmen nach Expertenstandards.'
              : 'Ihre Notizen werden für den/die Case Manager:in optimiert: Teilhabeplanung nach SGB IX und ICF, personenzentrierte Ziele und Netzwerkkoordination.'}
          </p>
        </div>
      </main>

      {/* Begrüßung beim ersten Mal — Text von Niklas, einmalig pro Konto */}
      {showWillkommen && (
        <div className="fixed inset-0 bg-black bg-opacity-50 overflow-y-auto z-50 p-4 flex items-start sm:items-center justify-center">
          <div className={`relative my-auto w-full max-w-md rounded-lg shadow-2xl p-6 sm:p-8 ${
            theme === 'light' ? 'bg-white' : 'bg-gray-800'
          }`}>
            <button
              onClick={willkommenSchliessen}
              aria-label="Dialog schließen"
              className={`absolute top-3 right-3 p-2 rounded-lg transition-colors ${
                theme === 'light'
                  ? 'text-gray-500 hover:bg-gray-100'
                  : 'text-gray-400 hover:bg-gray-700'
              }`}
            >
              ✕
            </button>

            <div className="text-center">
              <div className="mb-3 flex justify-center">
                <img src="/logo.jpg" alt="HEP-QuickWrite Logo" className="rounded-lg h-16 w-16 object-contain" />
              </div>
              <h2 className={`text-xl sm:text-2xl font-bold mb-4 ${
                theme === 'light' ? 'text-gray-900' : 'text-gray-100'
              }`}>
                Schön, dass du da bist 👋
              </h2>

              <div className={`text-left space-y-3 text-sm sm:text-base ${
                theme === 'light' ? 'text-gray-600' : 'text-gray-300'
              }`}>
                <p>
                  HEP-QuickWrite ist ein <span className="font-semibold">Ein-Mann-Projekt</span>: von mir gebaut,
                  neben dem Hauptberuf in der Heilerziehungspflege — in Feierabenden und Wochenenden. Kein Konzern,
                  keine Agentur. Nur ich.
                </p>
                <p>
                  Und genau deshalb <span className="font-semibold">wächst die App nur mit dir</span>: Was hakt?
                  Was fehlt? Was nervt? Schreib es mir — der Support-Knopf im Menü landet direkt bei mir, eine
                  Zeile reicht.
                </p>
                <p>Danke, dass du dabei bist. 🙏</p>
              </div>

              <button
                onClick={willkommenSchliessen}
                className="mt-6 w-full min-h-11 py-3 px-6 rounded-lg font-medium bg-indigo-600 hover:bg-indigo-700 text-white shadow-md transition-all"
              >
                Alles klar, los geht&apos;s
              </button>
              <p className={`mt-3 text-xs ${theme === 'light' ? 'text-gray-500' : 'text-gray-400'}`}>
                Viel Erfolg beim nächsten Bericht — Niklas
              </p>
            </div>
          </div>
        </div>
      )}

      {showPaywall && (
        <div className="fixed inset-0 bg-black bg-opacity-50 overflow-y-auto z-50 p-4 flex items-start sm:items-center justify-center">
          <div className={`relative my-auto w-full max-w-md rounded-lg shadow-2xl p-8 ${
            theme === 'light' ? 'bg-white' : 'bg-gray-800'
          }`}>
            <button
              onClick={() => setShowPaywall(false)}
              aria-label="Dialog schließen"
              className={`absolute top-3 right-3 p-2 rounded-lg transition-colors ${
                theme === 'light'
                  ? 'text-gray-500 hover:bg-gray-100'
                  : 'text-gray-400 hover:bg-gray-700'
              }`}
            >
              ✕
            </button>
            <div className="text-center">
              {/* Logo im Paywall */}
              <div className="mb-4 flex justify-center">
                  <img src="/logo.jpg" alt="HEP-QuickWrite Logo"
                  className="rounded-lg"
                />
              </div>
              
              <h2 className={`text-2xl font-bold mb-2 ${
                theme === 'light' ? 'text-gray-900' : 'text-gray-100'
              }`}>
                Testphase beendet 🎉
              </h2>
              
              <p className={`text-lg font-semibold mb-6 ${
                theme === 'light' ? 'text-indigo-600' : 'text-indigo-400'
              }`}>
                Werde Profi-Nutzer!
              </p>

              <div className="text-left mb-8 space-y-4">
                <div className="flex items-start gap-3">
                  <CheckCircle className="w-6 h-6 text-green-500 flex-shrink-0 mt-1" />
                  <div>
                    <p className={`font-semibold ${
                      theme === 'light' ? 'text-gray-900' : 'text-gray-100'
                    }`}>
                      Unbegrenzte Berichte
                    </p>
                    <p className={`text-sm ${
                      theme === 'light' ? 'text-gray-600' : 'text-gray-400'
                    }`}>
                      Erstelle so viele Fachberichte wie du brauchst
                    </p>
                  </div>
                </div>

                <div className="flex items-start gap-3">
                  <CheckCircle className="w-6 h-6 text-green-500 flex-shrink-0 mt-1" />
                  <div>
                    <p className={`font-semibold ${
                      theme === 'light' ? 'text-gray-900' : 'text-gray-100'
                    }`}>
                      7 Tage kostenlos testen
                    </p>
                    <p className={`text-sm ${
                      theme === 'light' ? 'text-gray-600' : 'text-gray-400'
                    }`}>
                      Dann nur 10€/Monat
                    </p>
                  </div>
                </div>

                <div className="flex items-start gap-3">
                  <CheckCircle className="w-6 h-6 text-green-500 flex-shrink-0 mt-1" />
                  <div>
                    <p className={`font-semibold ${
                      theme === 'light' ? 'text-gray-900' : 'text-gray-100'
                    }`}>
                      Klienten-Historie
                    </p>
                    <p className={`text-sm ${
                      theme === 'light' ? 'text-gray-600' : 'text-gray-400'
                    }`}>
                      Alle Berichte zentral gespeichert
                    </p>
                  </div>
                </div>
              </div>

              {istApp && (
                <div className={`mb-6 p-4 rounded-lg border-2 ${
                  theme === 'light'
                    ? 'bg-amber-50 border-amber-200'
                    : 'bg-amber-900/20 border-amber-700'
                }`}>
                  <p className={`text-sm font-semibold mb-1 ${
                    theme === 'light' ? 'text-amber-800' : 'text-amber-300'
                  }`}>
                    Pro-Abo in der Android-App nicht verfügbar
                  </p>
                  <p className={`text-xs ${
                    theme === 'light' ? 'text-amber-700' : 'text-amber-400'
                  }`}>
                    Deine Gratis-Berichte funktionieren wie gewohnt weiter. Das Pro-Abo kann
                    derzeit nur außerhalb der App abgeschlossen werden.
                  </p>
                </div>
              )}

              {!istApp && (<>
              {/* Einzelkauf: ein Bericht für 2 € — billiger Einstieg ohne Abo */}
              <div className={`mb-4 p-4 rounded-lg border-2 ${
                theme === 'light'
                  ? 'bg-indigo-50 border-indigo-200'
                  : 'bg-indigo-900/20 border-indigo-700'
              }`}>
                <p className={`text-sm font-semibold mb-1 ${
                  theme === 'light' ? 'text-indigo-900' : 'text-indigo-200'
                }`}>
                  Lieber einzeln? Ein Bericht für 2 €
                </p>
                <p className={`text-xs mb-3 ${
                  theme === 'light' ? 'text-indigo-800' : 'text-indigo-300'
                }`}>
                  Kein Abo, kein Ablaufdatum — das Guthaben gilt, bis du den Bericht erstellst.
                </p>
                <button
                  onClick={async () => {
                    if (!user) return;
                    try {
                      const response = await fetch('/api/create-checkout-report', {
                        method: 'POST',
                        headers: { 'Content-Type': 'application/json' },
                        body: JSON.stringify({
                          // eslint-disable-next-line @typescript-eslint/no-non-null-asserted-optional-chain
                          userId: user.id,
                          userEmail: user.primaryEmailAddress?.emailAddress || user.emailAddresses[0].emailAddress,
                        }),
                      });
                      const data = await response.json();
                      if (data.url) {
                        window.location.href = data.url;
                      } else {
                        alert('Fehler: ' + (data.error || 'Unbekannter Fehler'));
                      }
                    } catch (error) {
                      alert('Fehler beim Öffnen des Checkout.');
                    }
                  }}
                  className={`w-full py-3 px-4 rounded-lg font-bold border-2 transition-all ${
                    theme === 'light'
                      ? 'border-indigo-600 text-indigo-700 hover:bg-indigo-100'
                      : 'border-indigo-400 text-indigo-200 hover:bg-indigo-900/40'
                  }`}
                >
                  Einzelbericht für 2 € kaufen
                </button>
              </div>

              <p className={`text-center text-xs mb-4 ${
                theme === 'light' ? 'text-gray-500' : 'text-gray-400'
              }`}>
                — oder unbegrenzt mit dem Abo —
              </p>

              {/* Trial-Hinweis */}
              <div className={`mb-4 p-4 rounded-lg border-2 ${
                theme === 'light' 
                  ? 'bg-green-50 border-green-200' 
                  : 'bg-green-900/20 border-green-700'
              }`}>
                <p className={`text-sm font-semibold mb-2 ${
                  theme === 'light' ? 'text-green-800' : 'text-green-300'
                }`}>
                  ✅ 7 Tage komplett kostenlos
                </p>
                <p className={`text-xs ${
                  theme === 'light' ? 'text-green-700' : 'text-green-400'
                }`}>
                  • Keine Zahlung während der Testphase<br />
                  • Jederzeit kündbar<br />
                  • Erste Abbuchung erst am Tag 8 (10€/Monat)
                </p>
              </div>

              {/* Zahlungsmethoden-Hinweis */}
              <div className={`mb-6 p-3 rounded-lg ${
                theme === 'light' 
                  ? 'bg-blue-50 border border-blue-200' 
                  : 'bg-blue-900/20 border border-blue-700'
              }`}>
                <p className={`text-xs text-center ${
                  theme === 'light' ? 'text-blue-700' : 'text-blue-300'
                }`}>
                  💳 Bezahlung per <strong>Kreditkarte, Debitkarte oder Bankverbindung</strong>
                </p>
              </div>

              <button
                onClick={async () => {
                  if (!user) return;
                  try {
                    const response = await fetch('/api/create-checkout', {
                      method: 'POST',
                      headers: { 'Content-Type': 'application/json' },
                      body: JSON.stringify({
                        userId: user.id,
                        userEmail: user.primaryEmailAddress?.emailAddress || user.emailAddresses[0].emailAddress,
                      }),
                    });
                    const data = await response.json();
                    if (data.url) {
                      window.location.href = data.url;
                    } else {
                      alert('Fehler: ' + (data.error || 'Unbekannter Fehler'));
                    }
                  } catch (error) {
                    alert('Fehler beim Öffnen des Checkout.');
                  }
                }}
                className="w-full bg-gradient-to-r from-indigo-600 to-purple-600 hover:from-indigo-700 hover:to-purple-700 text-white font-bold py-4 px-6 rounded-lg transition-all transform hover:scale-105 shadow-lg mb-3"
              >
                Jetzt 7 Tage kostenlos testen
              </button>

              <p className={`text-xs text-center mb-3 ${
                theme === 'light' ? 'text-gray-500' : 'text-gray-500'
              }`}>
                Kündigung jederzeit möglich über dein Kundenkonto
              </p>
              </>)}

              <button
                onClick={() => setShowPaywall(false)}
                className={`w-full py-2 px-4 rounded-lg font-medium transition-all ${
                  theme === 'light'
                    ? 'text-gray-600 hover:bg-gray-100'
                    : 'text-gray-400 hover:bg-gray-700'
                }`}
              >
                Später
              </button>
            </div>
          </div>
        </div>
      )}

      {showSupport && (
        <div className="fixed inset-0 bg-black bg-opacity-50 overflow-y-auto z-50 p-4 flex items-start sm:items-center justify-center">
          <div className={`relative my-auto w-full max-w-md rounded-lg shadow-2xl p-8 ${
            theme === 'light' ? 'bg-white' : 'bg-gray-800'
          }`}>
            <div className="flex items-center justify-between mb-4">
              <h2 className={`text-xl font-bold ${
                theme === 'light' ? 'text-gray-800' : 'text-gray-100'
              }`}>💬 Support</h2>
              <button
                onClick={() => { setShowSupport(false); setSupportSent(false); }}
                className={`p-2 rounded-lg ${
                  theme === 'light' ? 'hover:bg-gray-100' : 'hover:bg-gray-700'
                }`}
              >
                ✕
              </button>
            </div>

            {supportSent ? (
              <div className="text-center py-8">
                <div className="text-5xl mb-4">✅</div>
                <p className={`font-medium ${theme === 'light' ? 'text-gray-700' : 'text-gray-200'}`}>
                  Vielen Dank! Deine Anfrage wurde gesendet.
                </p>
                <p className={`text-sm mt-2 ${theme === 'light' ? 'text-gray-500' : 'text-gray-400'}`}>
                  Wir melden uns so schnell wie möglich.
                </p>
              </div>
            ) : (
              <div className="space-y-4">
                <div>
                  <label className={`block text-sm font-medium mb-1 ${
                    theme === 'light' ? 'text-gray-700' : 'text-gray-300'
                  }`}>Name</label>
                  <input
                    type="text"
                    value={supportName}
                    onChange={(e) => setSupportName(e.target.value)}
                    placeholder="Dein Name"
                    className={`w-full p-3 rounded-lg border-2 focus:ring-2 transition-all ${
                      theme === 'light'
                        ? 'bg-white border-gray-300 focus:ring-indigo-500'
                        : 'bg-gray-700 border-gray-600 focus:ring-indigo-400 text-white'
                    }`}
                  />
                </div>
                <div>
                  <label className={`block text-sm font-medium mb-1 ${
                    theme === 'light' ? 'text-gray-700' : 'text-gray-300'
                  }`}>E-Mail</label>
                  <input
                    type="email"
                    value={supportEmail}
                    onChange={(e) => setSupportEmail(e.target.value)}
                    placeholder="deine@email.de"
                    className={`w-full p-3 rounded-lg border-2 focus:ring-2 transition-all ${
                      theme === 'light'
                        ? 'bg-white border-gray-300 focus:ring-indigo-500'
                        : 'bg-gray-700 border-gray-600 focus:ring-indigo-400 text-white'
                    }`}
                  />
                </div>
                <div>
                  <label className={`block text-sm font-medium mb-1 ${
                    theme === 'light' ? 'text-gray-700' : 'text-gray-300'
                  }`}>Nachricht</label>
                  <textarea
                    value={supportMessage}
                    onChange={(e) => setSupportMessage(e.target.value)}
                    placeholder="Wie können wir helfen?"
                    rows={4}
                    className={`w-full p-3 rounded-lg border-2 focus:ring-2 transition-all resize-none ${
                      theme === 'light'
                        ? 'bg-white border-gray-300 focus:ring-indigo-500'
                        : 'bg-gray-700 border-gray-600 focus:ring-indigo-400 text-white'
                    }`}
                  />
                </div>
                <button
                  onClick={async () => {
                    if (!supportName.trim() || !supportEmail.trim() || !supportMessage.trim()) {
                      alert('Bitte alle Felder ausfüllen.');
                      return;
                    }
                    setSupportSending(true);
                    try {
                      const res = await fetch('/api/support', {
                        method: 'POST',
                        headers: { 'Content-Type': 'application/json' },
                        body: JSON.stringify({
                          name: supportName,
                          email: supportEmail,
                          message: supportMessage,
                        }),
                      });
                      if (res.ok) {
                        setSupportSent(true);
                      } else {
                        const data = await res.json();
                        alert('Fehler: ' + (data.error || 'Unbekannter Fehler'));
                      }
                    } catch (e) {
                      alert('Fehler beim Senden der Anfrage.');
                    } finally {
                      setSupportSending(false);
                    }
                  }}
                  disabled={supportSending}
                  className="w-full py-3 px-6 rounded-lg font-medium bg-indigo-600 hover:bg-indigo-700 text-white shadow-md transition-all disabled:opacity-50"
                >
                  {supportSending ? 'Sende...' : 'Anfrage senden'}
                </button>
              </div>
            )}
          </div>
        </div>
      )}

      <footer className={`mt-16 py-6 border-t transition-colors duration-300 ${
        theme === 'light' ? 'border-gray-200' : 'border-gray-700'
      }`}>
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
          <div className="flex flex-col sm:flex-row justify-between items-center gap-4">
            <div className="flex items-center gap-3">
                <img src="/logo.jpg" alt="HEP-QuickWrite Logo"
                className="rounded h-8 w-8 object-contain"
              />
              <p className={`text-sm ${
                theme === 'light' ? 'text-gray-500' : 'text-gray-400'
              }`}>
                © 2026 HEP-QuickWrite. Alle Rechte vorbehalten.
              </p>
            </div>
            <button
              onClick={() => router.push('/konto-loeschen')}
              className={`text-sm hover:underline ${
                theme === 'light' ? 'text-gray-500' : 'text-gray-400'
              }`}
            >
              Konto löschen
            </button>
          </div>
        </div>
      </footer>
    </div>
  );
}
