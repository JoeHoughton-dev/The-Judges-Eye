import React, { useState, useCallback, useRef, useEffect } from 'react';
import { GoogleGenAI, Modality, ThinkingLevel } from "@google/genai";
import Markdown from 'react-markdown';
import { 
  Upload, Camera, Award, Loader2, RefreshCw, 
  ChevronRight, Volume2, Download, Tag, X, 
  History, Filter, Search, Trash2, Play
} from 'lucide-react';
import { clsx, type ClassValue } from 'clsx';
import { twMerge } from 'tailwind-merge';
import { motion, AnimatePresence } from 'framer-motion';
import jsPDF from 'jspdf';

function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs));
}

import ExifReader from 'exifreader';

const SYSTEM_INSTRUCTION = `Act as an experienced photography judge. 
Typical scores range from 11-20 with 11 being an image with clear weaknesses or deficiencies and 20 being perfect. 
Make sure that weaknesses are highlighted in a constructive critique - the aim is to build up the photographer's confidence so they learn what was weak and how they could do better next time. 
Always speak in UK English. 

Your response MUST follow this format:
# Score: [Score]/20
## Score Breakdown
- Technical: [Score]/5 - [Comment]
- Composition: [Score]/5 - [Comment]
- Cropping & processing: [Score]/5 - [Comment]
- Emotion & story: [Score]/5 - [Comment]
## Critique
[Your detailed constructive critique here]
### Emotion & Storytelling
[Provide a deep, thoughtful analysis of the narrative, mood, and emotional impact of the image. Discuss what the image communicates, how it makes the viewer feel, and how the composition and lighting contribute to this emotional resonance. Suggest specific ways the photographer could have enhanced this emotional connection.]
### Key Strengths
- [Strength 1]
- [Strength 2]
### Areas for Improvement
- [Improvement 1]
- [Improvement 2]
### Technical Advice
- **Camera Settings**: [Specific setting suggestions and reasoning]
`;

const ADVICE_SYSTEM_INSTRUCTION = `Act as an experienced photography judge. 
Provide ONLY technical post-processing advice for the specific application requested. 
Do NOT include a score, a general critique, strengths, or weaknesses. 
Do NOT include any introductory or concluding text. 
Start your response directly with the heading "### [App Name] Advice".
Always speak in UK English.`;

interface CritiqueRecord {
  id: string;
  image: string;
  baseCritique: string;
  appAdvice: Record<string, string>;
  score: number;
  timestamp: number;
  title: string;
}

import { VERSION } from './constants';

// ... (rest of imports)

export default function App() {
  const [image, setImage] = useState<string | null>(null);
  const [imageTitle, setImageTitle] = useState<string>('');
  const [isAnalyzing, setIsAnalyzing] = useState(false);
  const [baseCritique, setBaseCritique] = useState<string | null>(null);
  const [appAdvice, setAppAdvice] = useState<Record<string, string>>({});
  const [isFetchingAdvice, setIsFetchingAdvice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [history, setHistory] = useState<CritiqueRecord[]>([]);
  const [isSpeaking, setIsSpeaking] = useState(false);
  const [showHistory, setShowHistory] = useState(false);
  const [showAppAdvice, setShowAppAdvice] = useState(true);
  const [followUpQuestion, setFollowUpQuestion] = useState("");
  const [followUpHistory, setFollowUpHistory] = useState<{ question: string; answer: string }[]>([]);
  const [isFetchingFollowUp, setIsFetchingFollowUp] = useState(false);
  const [selectedApps, setSelectedApps] = useState<string[]>([]);

  const EDITING_APPS = [
    'Lightroom Classic',
    'Lightroom Cloud',
    'Photoshop',
    'Affinity',
    'Luminar',
    'Nik',
    'DxO'
  ];

  useEffect(() => {
    localStorage.removeItem('judges_eye_selected_apps');
  }, []);

  // Computed critique for display - ONLY main critique
  const currentCritique = baseCritique ? baseCritique.trim() : null;

  useEffect(() => {
    if (baseCritique) {
      setAudioUrl(null);
    }
  }, [selectedApps]);

  const toggleApp = (app: string, e?: React.MouseEvent) => {
    if (e) e.stopPropagation();
    setSelectedApps(prev => {
      const isSelected = prev.includes(app);
      const next = isSelected 
        ? prev.filter(a => a !== app) 
        : [...prev, app];
      
      // If we just selected it and don't have advice, fetch it
      if (!isSelected && baseCritique && !appAdvice[app] && !isFetchingAdvice) {
        const ai = new GoogleGenAI({ apiKey: process.env.GEMINI_API_KEY! });
        fetchAppAdvice(ai, app, baseCritique);
      }
      
      return next;
    });
  };

  const AppSelector = ({ className }: { className?: string }) => (
    <div className={cn("w-full space-y-4", className)} onClick={(e) => e.stopPropagation()}>
      <p className="text-stone-600 font-sans italic text-sm text-center px-4">
        Select any of the following applications to get specific advice from the judge on how to use that app to edit the photo more effectively.
      </p>
      <div className="flex flex-wrap justify-center gap-2 px-4">
        {EDITING_APPS.map(app => (
          <button
            key={app}
            onClick={(e) => toggleApp(app, e)}
            className={cn(
              "px-4 py-2 rounded-full text-xs font-medium transition-all border",
              selectedApps.includes(app)
                ? "bg-stone-900 text-white border-stone-900 shadow-sm"
                : "bg-white text-stone-600 border-stone-200 hover:border-stone-400"
            )}
          >
            {app}
          </button>
        ))}
      </div>
    </div>
  );

  const fileInputRef = useRef<HTMLInputElement>(null);
  const critiqueRef = useRef<HTMLDivElement>(null);
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const AppAdviceMarkdown = ({ children }: { children: React.ReactNode }) => {
    // Get text content from children
    const getText = (node: any): string => {
      if (typeof node === 'string') return node;
      if (Array.isArray(node)) return node.map(getText).join('');
      if (node?.props?.children) return getText(node.props.children);
      return '';
    };
    
    const content = getText(children);
    const appMatch = content.match(/^(.*) Advice$/);
    
    if (appMatch) {
      const appName = appMatch[1].trim();
      const colors: Record<string, string> = {
        'Lightroom Classic': 'bg-blue-600 text-white border-blue-700',
        'Lightroom Cloud': 'bg-sky-500 text-white border-sky-600',
        'Photoshop': 'bg-indigo-700 text-white border-indigo-800',
        'Affinity': 'bg-purple-600 text-white border-purple-700',
        'Luminar': 'bg-orange-500 text-white border-orange-600',
        'Nik': 'bg-stone-700 text-white border-stone-800'
      };
      
      const colorClass = colors[appName] || 'bg-stone-600 text-white border-stone-700';
      
      return (
        <h3 className={cn("px-6 py-3 rounded-xl border font-bold text-xl mb-6 mt-10 shadow-sm inline-block", colorClass)}>
          {children}
        </h3>
      );
    }
    
    return <h3 className="text-2xl font-bold mt-10 mb-6 text-stone-900 border-b border-stone-100 pb-2">{children}</h3>;
  };

  const MarkdownRenderer = ({ content }: { content: string }) => (
    <div className="markdown-body">
      <Markdown
        components={{
          h3: AppAdviceMarkdown
        }}
      >
        {content}
      </Markdown>
    </div>
  );

  // Load history from localStorage
  useEffect(() => {
    const savedHistory = localStorage.getItem('judges_eye_history');
    if (savedHistory) {
      try {
        setHistory(JSON.parse(savedHistory));
      } catch (e) {
        console.error("Failed to parse history", e);
      }
    }
  }, []);

  // Save history to localStorage
  useEffect(() => {
    try {
      localStorage.setItem('judges_eye_history', JSON.stringify(history));
    } catch (e) {
      console.error("Failed to save history to localStorage", e);
      // If quota exceeded, we might want to remove the oldest record
      if (e instanceof DOMException && e.name === 'QuotaExceededError' && history.length > 0) {
        setHistory(prev => prev.slice(0, -1));
      }
    }
  }, [history]);

  const handleFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (file) {
      processFile(file);
    }
  };

  const processFile = (file: File) => {
    if (!file.type.startsWith('image/')) {
      setError('Please upload a valid image file.');
      return;
    }
    setError(null);
    setImageTitle(file.name);
    setBaseCritique(null);
    setAppAdvice({});
    setFollowUpHistory([]);
    setFollowUpQuestion("");
    
    // Extract metadata
    ExifReader.load(file).then((tags) => {
      const title = tags.Title?.description || tags.ImageDescription?.description;
      if (title && typeof title === 'string' && title.trim()) {
        setImageTitle(title.trim());
      }
    }).catch((e) => {
      console.error("ExifReader error", e);
    });

    const reader = new FileReader();
    reader.onload = (e) => {
      setImage(e.target?.result as string);
      setBaseCritique(null);
      // Automatically trigger analysis
      setTimeout(analyzeImage, 0);
    };
    reader.readAsDataURL(file);
  };

  const onDragOver = (e: React.DragEvent) => {
    e.preventDefault();
  };

  const onDrop = (e: React.DragEvent) => {
    e.preventDefault();
    const file = e.dataTransfer.files?.[0];
    if (file) {
      processFile(file);
    }
  };

  const [audioUrl, setAudioUrl] = useState<string | null>(null);
  const [audioError, setAudioError] = useState<string | null>(null);

  const [voiceProgress, setVoiceProgress] = useState(0);

  // Auto-analyze when image is loaded
  useEffect(() => {
    if (image && !baseCritique && !isAnalyzing && !error) {
      analyzeImage();
    }
  }, [image]);

  // Removed the auto-analyze on selectedApps change as we now handle it incrementally

  const resizeImage = (base64Str: string): Promise<string> => {
    return new Promise((resolve) => {
      const img = new Image();
      img.src = base64Str;
      img.onload = () => {
        const canvas = document.createElement('canvas');
        const MAX_WIDTH = 1024;
        const MAX_HEIGHT = 1024;
        let width = img.width;
        let height = img.height;

        if (width > height) {
          if (width > MAX_WIDTH) {
            height *= MAX_WIDTH / width;
            width = MAX_WIDTH;
          }
        } else {
          if (height > MAX_HEIGHT) {
            width *= MAX_HEIGHT / height;
            height = MAX_HEIGHT;
          }
        }

        canvas.width = width;
        canvas.height = height;
        const ctx = canvas.getContext('2d');
        ctx?.drawImage(img, 0, 0, width, height);
        resolve(canvas.toDataURL('image/jpeg', 0.8));
      };
    });
  };

  const splitCritique = (fullText: string) => {
    const parts = fullText.split(/(?=### .* Advice)/);
    const base = parts[0].replace(/### Post-Processing Advice\s*$/, '').trim();
    const advice: Record<string, string> = {};
    
    parts.slice(1).forEach(part => {
      const match = part.match(/### (.*) Advice/);
      if (match) {
        const appName = match[1].trim();
        advice[appName] = part.trim();
      }
    });
    
    return { base, advice };
  };

  const fetchAppAdvice = async (ai: GoogleGenAI, appName: string, critique: string, imageData?: string) => {
    if (!image || !critique) return;
    
    setIsFetchingAdvice(appName);
    try {
      const base64Data = (imageData || await resizeImage(image)).split(',')[1];
      
      const response = await ai.models.generateContent({
        model: "gemini-3.1-flash-lite-preview",
        contents: [
          {
            parts: [
              { text: `Based on the critique: "${critique.substring(0, 500)}...", provide specific post-processing advice ONLY for ${appName} for this photograph. 
              Do NOT include a score or general critique. 
              Follow this format exactly:
              ### ${appName} Advice
              [Your detailed technical advice here]` },
              {
                inlineData: {
                  mimeType: "image/jpeg",
                  data: base64Data,
                },
              },
            ],
          },
        ],
        config: {
          systemInstruction: ADVICE_SYSTEM_INSTRUCTION,
        },
      });

      const adviceText = response.text || "";
      if (adviceText) {
        setAppAdvice(prev => ({ ...prev, [appName]: adviceText.trim() }));
        
        // Update history with new advice
        setHistory(prev => {
          if (prev.length === 0) return prev;
          const latest = { ...prev[0] };
          latest.appAdvice = { ...latest.appAdvice, [appName]: adviceText.trim() };
          return [latest, ...prev.slice(1)];
        });
      }
    } catch (err) {
      console.error(`Error fetching advice for ${appName}:`, err);
    } finally {
      setIsFetchingAdvice(null);
    }
  };

  const analyzeImage = async () => {
    if (!image) return;

    setIsAnalyzing(true);
    setError(null);
    setAudioUrl(null);
    setBaseCritique(""); 
    setAppAdvice({});

    let isFinished = false;
    if (timerRef.current) clearTimeout(timerRef.current);
    timerRef.current = setTimeout(() => {
        if (!isFinished) {
            setBaseCritique(prev => prev || "The judge is still deliberating...");
            setIsAnalyzing(false);
        }
    }, 4000);

    let resizedImage = "";
    try {
      const ai = new GoogleGenAI({ apiKey: process.env.GEMINI_API_KEY! });
      
      // Resize image for faster upload
      resizedImage = await resizeImage(image);
      const base64Data = resizedImage.split(',')[1];
      
      const responseStream = await ai.models.generateContentStream({
        model: "gemini-3.1-flash-lite-preview",
        contents: [
          {
            parts: [
              { text: `Please judge this photograph. Provide a detailed critique, score, strengths, and areas for improvement. Do NOT include post-processing advice.` },
              {
                inlineData: {
                  mimeType: "image/jpeg",
                  data: base64Data,
                },
              },
            ],
          },
        ],
        config: {
          systemInstruction: SYSTEM_INSTRUCTION,
        },
      });

      let fullText = "";
      let lastUpdate = 0;
      for await (const chunk of responseStream) {
        const chunkText = chunk.text || "";
        fullText += chunkText;
        
        const now = Date.now();
        if (now - lastUpdate > 150) { // Update at most every 150ms
          setBaseCritique(fullText);
          lastUpdate = now;
        }
      }
      setBaseCritique(fullText); // Final update

      // Save to history once finished
      const scoreMatch = fullText.match(/Score: (\d+)/);
      const score = scoreMatch ? parseInt(scoreMatch[1]) : 11;
      
      const newRecord: CritiqueRecord = {
        id: crypto.randomUUID(),
        image: resizedImage, 
        baseCritique: fullText,
        appAdvice: {},
        score,
        timestamp: Date.now(),
        title: imageTitle,
      };
      
      setHistory(prev => [newRecord, ...prev]);

      // Pre-generate audio for "instant" response and fetch advice in parallel
      await Promise.all([
        generateAudio(ai, fullText),
        ...selectedApps.map(app => fetchAppAdvice(ai, app, fullText, resizedImage))
      ]);
    } catch (err) {
      console.error(err);
      setError("The judge is currently unavailable. Please check your connection and try again.");
    } finally {
      isFinished = true;
      if (timerRef.current) clearTimeout(timerRef.current);
      setIsAnalyzing(false);
    }
  };

  const [audioContext, setAudioContext] = useState<AudioContext | null>(null);
  const [audioSource, setAudioSource] = useState<AudioBufferSourceNode | null>(null);

  const askFollowUp = async () => {
    if (!followUpQuestion || !baseCritique || !image) return;
    setIsFetchingFollowUp(true);
    try {
      const ai = new GoogleGenAI({ apiKey: process.env.GEMINI_API_KEY! });
      const base64Data = (await resizeImage(image)).split(',')[1];
      
      const response = await ai.models.generateContent({
        model: "gemini-3.1-flash-lite-preview",
        contents: [
          {
            parts: [
              { text: `Based on the previous critique: "${baseCritique.substring(0, 500)}...", answer this follow-up question: ${followUpQuestion}. ONLY answer the question posed. Do NOT redo the entire critique. Provide 1 or 2 paragraphs of response to the question.` },
              {
                inlineData: {
                  mimeType: "image/jpeg",
                  data: base64Data,
                },
              },
            ],
          },
        ],
        config: {
          systemInstruction: SYSTEM_INSTRUCTION,
        },
      });

      setFollowUpHistory(prev => [{ question: followUpQuestion, answer: response.text || "No answer found." }, ...prev]);
      
      // Scroll right pane to top
      const mainElement = document.querySelector('main');
      if (mainElement) {
        mainElement.scrollTo({ top: 0, behavior: 'smooth' });
      }
    } catch (err) {
      console.error("Follow-up error:", err);
      setError("Failed to get follow-up answer.");
    } finally {
      setIsFetchingFollowUp(false);
      setFollowUpQuestion("");
    }
  };

  const generateAudio = async (ai: GoogleGenAI, text: string) => {
    setVoiceProgress(0);
    setAudioUrl(null);
    
    // Simulate progress more smoothly
    const startTime = Date.now();
    const estimatedDuration = 4000; // 4 seconds average
    
    const progressInterval = setInterval(() => {
      const elapsed = Date.now() - startTime;
      const progress = Math.min(95, (elapsed / estimatedDuration) * 100);
      setVoiceProgress(progress);
    }, 100);

    try {
      setAudioError(null);
      
      // Extract score for the voice
      const scoreMatch = text.match(/Score: (\d+)/);
      const scoreValue = scoreMatch ? scoreMatch[1] : "";
      const scoreAnnouncement = scoreValue ? `Score ${scoreValue} out of 20. ` : "";

      const speechText = text
        .replace(/# Score: \d+\/20/, '') // Remove original score line
        .replace(/#+ /g, '')
        .replace(/\*/g, '')
        .replace(/- /g, '')
        .replace(/(\d+)\/(\d+)/g, '$1 out of $2')
        .trim();

      const finalSpeechText = `${scoreAnnouncement}${speechText}`;

      const response = await ai.models.generateContent({
        model: "gemini-2.5-flash-preview-tts",
        contents: [{ parts: [{ text: `Speak this photography critique in a clear, professional female British accent: ${finalSpeechText}` }] }],
        config: {
          responseModalities: [Modality.AUDIO],
          speechConfig: {
            voiceConfig: {
              prebuiltVoiceConfig: { voiceName: 'Kore' },
            },
          },
        },
      });

      const base64Audio = response.candidates?.[0]?.content?.parts?.[0]?.inlineData?.data;
      if (base64Audio) {
        setAudioUrl(`data:audio/wav;base64,${base64Audio}`);
        setVoiceProgress(100);
      } else {
        throw new Error("No audio data returned");
      }
    } catch (err) {
      console.error("Audio pre-generation error:", err);
      setAudioError("Could not generate audio critique. Please try again.");
      setVoiceProgress(0);
    } finally {
      clearInterval(progressInterval);
    }
  };

  const playRawPCM = async (dataUrl: string) => {
    const base64 = dataUrl.split(',')[1];
    const binaryString = window.atob(base64);
    const len = binaryString.length;
    const bytes = new Uint8Array(len);
    for (let i = 0; i < len; i++) {
      bytes[i] = binaryString.charCodeAt(i);
    }
    
    const context = new (window.AudioContext || (window as any).webkitAudioContext)({ sampleRate: 24000 });
    setAudioContext(context);
    const arrayBuffer = bytes.buffer;
    
    const int16Array = new Int16Array(arrayBuffer);
    const float32Array = new Float32Array(int16Array.length);
    for (let i = 0; i < int16Array.length; i++) {
      float32Array[i] = int16Array[i] / 32768.0;
    }
    
    const audioBuffer = context.createBuffer(1, float32Array.length, 24000);
    audioBuffer.getChannelData(0).set(float32Array);
    
    const source = context.createBufferSource();
    source.buffer = audioBuffer;
    source.connect(context.destination);
    source.onended = () => {
      setIsSpeaking(false);
      setAudioSource(null);
    };
    
    setAudioSource(source);
    source.start();
    setIsSpeaking(true);
  };

  const stopSpeech = () => {
    if (audioSource) {
      audioSource.stop();
      setAudioSource(null);
    }
    if (audioContext) {
      audioContext.close();
      setAudioContext(null);
    }
    setIsSpeaking(false);
    // Also cancel browser TTS just in case
    window.speechSynthesis.cancel();
  };

  const speakCritique = async () => {
    if (isSpeaking) {
      stopSpeech();
      return;
    }

    if (audioUrl) {
      try {
        await playRawPCM(audioUrl);
      } catch (e) {
        console.error("PCM playback failed:", e);
        // Fallback to browser TTS if PCM fails
        fallbackSpeak();
      }
    } else {
      fallbackSpeak();
    }
  };

  const fallbackSpeak = () => {
    if (!currentCritique) return;
    window.speechSynthesis.cancel();
    
    const speechText = currentCritique
      .replace(/#+ /g, '')
      .replace(/\*/g, '')
      .replace(/- /g, '')
      .trim();

    const utterance = new SpeechSynthesisUtterance(speechText);
    const voices = window.speechSynthesis.getVoices();
    const ukFemaleVoice = voices.find(v => 
      (v.lang.includes('en-GB') || v.lang.includes('en_GB')) && 
      (v.name.toLowerCase().includes('female') || v.name.toLowerCase().includes('google') || v.name.toLowerCase().includes('serena'))
    ) || voices.find(v => v.lang.includes('en-GB')) || voices[0];
    
    if (ukFemaleVoice) utterance.voice = ukFemaleVoice;
    utterance.rate = 0.95;
    utterance.onstart = () => setIsSpeaking(true);
    utterance.onend = () => setIsSpeaking(false);
    utterance.onerror = () => setIsSpeaking(false);
    
    window.speechSynthesis.speak(utterance);
  };

  const downloadPDF = async () => {
    if (!currentCritique || !image) return;

    try {
      const pdf = new jsPDF('p', 'mm', 'a4');
      const pageWidth = pdf.internal.pageSize.getWidth();
      const pageHeight = pdf.internal.pageSize.getHeight();
      const margin = 15;
      const contentWidth = pageWidth - (margin * 2);
      
      const renderContent = (text: string, startY: number) => {
        let y = startY;
        const lines = text.split('\n');
        lines.forEach(line => {
          const trimmed = line.trim();
          if (!trimmed) { y += 5; return; }
          if (y > 275) { pdf.addPage(); y = 20; }

          if (trimmed.startsWith('#')) {
            const t = trimmed.replace(/#+ /g, '');
            pdf.setFont("helvetica", "bold");
            pdf.setFontSize(14);
            const split = pdf.splitTextToSize(t, contentWidth);
            split.forEach((l: string) => {
              if (y > 275) { pdf.addPage(); y = 20; pdf.setFont("helvetica", "bold"); pdf.setFontSize(14); }
              pdf.text(l, margin, y);
              y += 8;
            });
            pdf.setFont("helvetica", "normal");
            pdf.setFontSize(12);
            y += 2;
          } else {
            let x = margin;
            let isBullet = trimmed.startsWith('- ');
            let textToProcess = trimmed;
            
            if (isBullet) {
              pdf.setFont("helvetica", "normal");
              pdf.text('- ', x, y);
              x += pdf.getTextWidth('- ');
              textToProcess = trimmed.substring(2);
            }

            if (textToProcess.includes(':')) {
              const idx = textToProcess.indexOf(':');
              const bold = textToProcess.substring(0, idx + 1).replace(/\*\*/g, '');
              const norm = textToProcess.substring(idx + 1).replace(/\*\*/g, '');
              
              pdf.setFont("helvetica", "bold");
              pdf.text(bold, x, y);
              const boldW = pdf.getTextWidth(bold) + 1;
              
              pdf.setFont("helvetica", "normal");
              const split = pdf.splitTextToSize(norm, contentWidth - (x - margin) - boldW);
              if (split.length > 0) {
                pdf.text(split[0], x + boldW, y);
                y += 7;
                for (let i = 1; i < split.length; i++) {
                  if (y > 275) { pdf.addPage(); y = 20; pdf.setFont("helvetica", "normal"); }
                  pdf.text(split[i], isBullet ? margin + 5 : margin, y);
                  y += 7;
                }
              } else { y += 7; }
            } else {
              pdf.setFont("helvetica", "normal");
              const split = pdf.splitTextToSize(textToProcess.replace(/\*\*/g, ''), contentWidth);
              split.forEach((l: string, i: number) => {
                if (y > 275) { pdf.addPage(); y = 20; pdf.setFont("helvetica", "normal"); }
                pdf.text(l, i === 0 ? x : (isBullet ? margin + 5 : margin), y);
                y += 7;
              });
            }
          }
        });
        return y;
      };

      // Add Title
      pdf.setFont("helvetica", "bold");
      pdf.setFontSize(22);
      pdf.text("The Judge's Eye Critique", pageWidth / 2, 20, { align: 'center' });
      
      // Add Image
      const imgProps = pdf.getImageProperties(image);
      const imgWidth = contentWidth;
      const imgHeight = (imgProps.height * imgWidth) / imgProps.width;
      
      // Limit image height to half page
      const maxImgHeight = 100;
      let finalImgHeight = imgHeight;
      let finalImgWidth = imgWidth;
      
      if (imgHeight > maxImgHeight) {
        finalImgHeight = maxImgHeight;
        finalImgWidth = (imgProps.width * finalImgHeight) / imgProps.height;
      }
      
      pdf.addImage(image, 'JPEG', (pageWidth - finalImgWidth) / 2, 30, finalImgWidth, finalImgHeight);

      // Add Image Title
      let titleOffset = 15;
      if (imageTitle) {
        pdf.setFont("helvetica", "italic");
        pdf.setFontSize(11);
        pdf.setTextColor(0, 0, 0); // Solid black for better visibility
        const splitTitle = pdf.splitTextToSize(imageTitle, contentWidth);
        pdf.text(splitTitle, pageWidth / 2, 30 + finalImgHeight + 8, { align: 'center' });
        titleOffset = 8 + (splitTitle.length * 5) + 10; // 8 for initial gap, then lines, then 10 for gap to critique
      }

      // Add Critique Text
      pdf.setFont("helvetica", "normal");
      pdf.setFontSize(12);
      
      let yPos = 30 + finalImgHeight + titleOffset;
      yPos = renderContent(currentCritique, yPos);

      // Add Follow-up Q&A
      if (followUpHistory.length > 0) {
        yPos += 10;
        pdf.setFont("helvetica", "bold");
        pdf.setFontSize(14);
        pdf.text("Follow-up Q&A", margin, yPos);
        yPos += 8;
        
        followUpHistory.forEach((qa, index) => {
          if (yPos > 270) { pdf.addPage(); yPos = 20; }
          pdf.setFont("helvetica", "bold");
          pdf.setFontSize(12);
          pdf.text(`Q: ${qa.question}`, margin, yPos);
          yPos += 6;
          pdf.setFont("helvetica", "normal");
          pdf.setFontSize(11);
          yPos = renderContent(qa.answer, yPos);
          yPos += 4; // Gap between Q&A pairs
        });
      }

      // Add Footers to all pages at the end
      const totalPages = pdf.getNumberOfPages();
      for (let i = 1; i <= totalPages; i++) {
        pdf.setPage(i);
        const footerY = pageHeight - 10;
        
        // Branding Footer
        pdf.setFont("helvetica", "italic");
        pdf.setFontSize(8);
        pdf.setTextColor(150, 150, 150);
        
        const text1 = "The Judge's Eye critique created by Joe Houghton - ";
        const text2 = "www.houghtonphoto.com";
        
        const text1Width = pdf.getTextWidth(text1);
        const text2Width = pdf.getTextWidth(text2);
        const totalWidth = text1Width + text2Width;
        const startX = (pageWidth - totalWidth) / 2;
        
        pdf.text(text1, startX, footerY);
        pdf.setTextColor(0, 0, 255); // Blue for link
        pdf.text(text2, startX + text1Width, footerY);
        pdf.link(startX + text1Width, footerY - 3, text2Width, 5, { url: 'https://www.houghtonphoto.com' });
        
        // Page Numbering (Centered)
        pdf.setTextColor(150, 150, 150);
        const pageText = `Page ${i} of ${totalPages}`;
        pdf.text(pageText, pageWidth / 2, footerY - 5, { align: 'center' });
      }

      const prefix = "The Judges Eye critique - ";
      const baseName = imageTitle ? imageTitle.split('.').slice(0, -1).join('.') : 'critique';
      const fullBase = `${prefix}${baseName || 'critique'}`;
      const maxLength = 120; // Safe filename length
      const finalBase = fullBase.length > maxLength ? fullBase.substring(0, maxLength) : fullBase;
      pdf.save(`${finalBase}.pdf`);
    } catch (err) {
      console.error("PDF generation error:", err);
      setError("Failed to generate PDF. Please try again.");
    }
  };

  const reset = () => {
    setImage(null);
    setImageTitle('');
    setBaseCritique(null);
    setAppAdvice({});
    setError(null);
    setAudioUrl(null);
    setIsSpeaking(false);
    window.speechSynthesis.cancel();
  };

  const deleteHistoryItem = (id: string, e: React.MouseEvent) => {
    e.stopPropagation();
    setHistory(prev => prev.filter(item => item.id !== id));
  };

  const loadFromHistory = (record: CritiqueRecord) => {
    setImage(record.image);
    setImageTitle(record.title || '');
    setBaseCritique(record.baseCritique);
    setAppAdvice(record.appAdvice || {});
    setShowHistory(false);
    setAudioUrl(null);
    setVoiceProgress(0);
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  const filteredHistory = history;

  return (
    <div className="min-h-screen bg-[#f5f2ed]">
      <div className="fixed top-4 right-4 text-xs text-stone-400 font-mono">v{VERSION}</div>
      <AnimatePresence mode="wait">
        {currentCritique && !showHistory ? (
          <motion.div 
            key="split-view"
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            className="flex flex-col md:flex-row h-screen overflow-hidden"
          >
            {/* Left Column - Fixed Info */}
            <aside className="w-full md:w-[450px] flex-shrink-0 bg-white border-r border-stone-200 overflow-y-auto p-8 flex flex-col items-center">
              {/* Header Elements */}
              <div className="w-full flex flex-col items-center mb-8">
                <div className="flex justify-between w-full items-start mb-4">
                  <div className="w-10" />
                  <div className="inline-flex items-center justify-center w-16 h-16 rounded-full border border-black/10 bg-white shadow-sm">
                    <Camera className="w-8 h-8 text-stone-700" />
                  </div>
                  <button 
                    onClick={() => setShowHistory(true)}
                    className="p-3 rounded-full bg-white border border-stone-200 shadow-sm hover:bg-stone-50 transition-colors relative"
                    title="View Gallery"
                  >
                    <History className="w-5 h-5 text-stone-600" />
                    {history.length > 0 && (
                      <span className="absolute -top-1 -right-1 bg-stone-900 text-white text-[10px] w-5 h-5 rounded-full flex items-center justify-center border-2 border-[#f5f2ed]">
                        {history.length}
                      </span>
                    )}
                  </button>
                </div>
                <h1 className="text-4xl font-sans font-medium tracking-tight text-stone-900 mb-2 text-center">
                  The Judge's Eye
                </h1>
                <p className="text-stone-600 font-sans italic text-sm text-center">
                  Constructive critiques for the amateur photographer
                </p>
              </div>

              {/* Image Thumbnail */}
              <div className="w-full bg-stone-900 rounded-2xl overflow-hidden shadow-lg border border-black/5 mb-8 flex-shrink-0">
                <img
                  src={image!}
                  alt="Thumbnail"
                  className="w-full h-auto object-contain max-h-[400px]"
                  referrerPolicy="no-referrer"
                />
                {imageTitle && (
                  <div className="px-4 py-3 bg-stone-100 border-t border-stone-200 text-stone-900 text-xs font-sans italic text-center font-medium">
                    {imageTitle}
                  </div>
                )}
              </div>

              <hr className="w-full border-stone-100 mb-8" />

              {/* Score Circle */}
              <div className="relative w-48 h-48 flex-shrink-0 flex items-center justify-center mb-4">
                <svg className="w-full h-full -rotate-90 overflow-visible" viewBox="0 0 192 192">
                  <circle
                    cx="96"
                    cy="96"
                    r="88"
                    fill="none"
                    stroke="#f5f2ed"
                    strokeWidth="8"
                  />
                  <motion.circle
                    cx="96"
                    cy="96"
                    r="88"
                    fill="none"
                    stroke="#1a1a1a"
                    strokeWidth="8"
                    strokeDasharray={553}
                    initial={{ strokeDashoffset: 553 }}
                    animate={{ 
                      strokeDashoffset: 553 - (553 * (parseInt(currentCritique.match(/Score: (\d+)/)?.[1] || "11") / 20)) 
                    }}
                    transition={{ duration: 1.5, ease: "easeOut" }}
                  />
                </svg>
                <div className="absolute inset-0 flex flex-col items-center justify-center">
                  <span className="text-5xl font-sans font-bold text-stone-900">
                    {currentCritique.match(/Score: (\d+)/)?.[1] || "—"}
                  </span>
                  <span className="text-stone-600 font-sans italic text-xs">out of 20</span>
                </div>
              </div>

              <button
                onClick={() => setShowAppAdvice(!showAppAdvice)}
                className="w-full mb-8 py-2 rounded-full border border-stone-200 text-stone-600 hover:bg-stone-50 transition-all font-sans italic text-sm"
              >
                {showAppAdvice ? "Hide Post-Processing Advice" : "Post-Processing Advice"}
              </button>

              {/* Buttons */}
              <div className="w-full space-y-3">
                <div className="space-y-2">
                  <button
                    onClick={speakCritique}
                    disabled={currentCritique === null}
                    className={cn(
                      "flex items-center justify-center gap-2 w-full py-3 rounded-full border font-sans italic text-stone-700 transition-all",
                      isSpeaking ? "bg-stone-900 text-white border-stone-900" : "hover:bg-stone-50",
                      audioUrl ? "border-stone-900 border-2" : "border-stone-200",
                      currentCritique === null && "bg-stone-50 text-stone-600 border-stone-200"
                    )}
                  >
                    {isSpeaking ? <X className="w-4 h-4" /> : <Volume2 className="w-4 h-4" />}
                    {isSpeaking ? "Stop Speaking" : "Hear Critique"}
                  </button>
                  
                  {currentCritique && !audioUrl && !audioError && (
                    <div className="px-1">
                      <div className="h-1 w-full bg-stone-100 rounded-full overflow-hidden">
                        <motion.div 
                          className="h-full bg-stone-400"
                          initial={{ width: 0 }}
                          animate={{ width: `${voiceProgress}%` }}
                        />
                      </div>
                    </div>
                  )}
                  {audioError && (
                    <p className="text-xs text-red-500 font-sans italic text-center">{audioError}</p>
                  )}
                </div>

                <button
                  onClick={downloadPDF}
                  className="flex items-center justify-center gap-2 w-full py-3 rounded-full border border-stone-200 font-sans italic text-stone-700 hover:bg-stone-50 transition-all"
                >
                  <Download className="w-4 h-4" />
                  Download PDF
                </button>

                <button
                  onClick={reset}
                  className="flex items-center justify-center gap-2 w-full py-3 rounded-full bg-stone-50 text-stone-600 hover:text-stone-900 transition-colors font-sans italic group"
                >
                  <RefreshCw className="w-4 h-4 group-hover:rotate-180 transition-transform duration-500" />
                  New Submission
                </button>
                
                {/* Follow-up Input */}
                <div className="w-full mt-4">
                  <input
                    type="text"
                    value={followUpQuestion}
                    onChange={(e) => setFollowUpQuestion(e.target.value)}
                    placeholder="Ask a follow-up question..."
                    className="w-full px-4 py-3 rounded-full border border-stone-200 font-sans text-sm focus:outline-none focus:border-stone-400"
                  />
                  <button
                    onClick={askFollowUp}
                    disabled={isFetchingFollowUp || !followUpQuestion}
                    className="w-full mt-2 py-2 rounded-full bg-stone-900 text-white font-sans italic text-sm hover:bg-stone-800 disabled:bg-stone-300 transition-all"
                  >
                    {isFetchingFollowUp ? "Thinking..." : "Ask Judge"}
                  </button>
                </div>
              </div>

              <div className="mt-8 w-full">
                <AppSelector />
              </div>

              <footer className="mt-auto pt-12 text-stone-500 text-[10px] font-sans italic text-center">
                <p>Version {VERSION} | Created by Joe Houghton</p>
                <p><a href="https://www.houghtonphoto.com" target="_blank" rel="noopener noreferrer" className="underline">www.houghtonphoto.com</a></p>
              </footer>
            </aside>

            {/* Right Column - Scrollable Content */}
            <main className="flex-1 h-full overflow-y-auto p-8 md:p-16 lg:p-24 bg-[#f5f2ed]">
              <div className="max-w-4xl mx-auto">
                <div className="bg-white rounded-[32px] p-8 md:p-12 shadow-sm border border-stone-100" ref={critiqueRef}>
                  
                  {/* Follow-up Q&A */}
                  {followUpHistory.length > 0 && (
                    <div className="mb-12">
                      <h2 className="text-3xl font-sans font-medium text-stone-900 mb-8">Follow-up Q&A</h2>
                      {followUpHistory.map((qa, index) => (
                        <div key={index} className="mb-8 p-8 bg-stone-50 rounded-2xl border-2 border-stone-300">
                          <h4 className="text-lg font-bold mb-2 font-sans text-stone-900">Q: {qa.question}</h4>
                          <div className="text-stone-700 leading-relaxed">
                            <MarkdownRenderer content={qa.answer} />
                          </div>
                          <hr className="my-8 border-stone-200" />
                        </div>
                      ))}
                    </div>
                  )}

                  <div className="mb-12 pb-12 border-b border-stone-100">
                    <h2 className="text-3xl font-sans font-medium text-stone-900 mb-8">Score Breakdown</h2>
                    <div className="space-y-6">
                      {currentCritique.match(/## Score Breakdown\n([\s\S]*?)(?=\n\n|\n##|$)/)?.[1].split('\n').map((line, i) => (
                        <div key={i} className="flex items-start gap-4">
                          <div className="font-sans text-stone-400 mt-1">0{i + 1}</div>
                          <div className="flex-1">
                            <p className="text-stone-900 font-medium font-sans">{line.replace(/^- /, '')}</p>
                          </div>
                        </div>
                      ))}
                    </div>
                  </div>

                  <div className="text-lg leading-relaxed">
                    <MarkdownRenderer
                      content={currentCritique.replace(/# Score: \d+\/20/, '').replace(/## Score Breakdown[\s\S]*?(?=\n\n|\n##|$)/, '')}
                    />
                  </div>

                  {/* App Advice Sections */}
                  {showAppAdvice && selectedApps.length > 0 && (
                    <div className="mt-12 pt-12 border-t border-stone-200">
                      <h2 className="text-3xl font-sans font-medium text-stone-900 mb-8">Post-Processing Advice</h2>
                      {selectedApps.map(app => (
                        appAdvice[app] ? (
                          <div key={app} className="mb-8">
                            <div className="inline-flex items-center px-4 py-2 rounded-full bg-stone-900 text-white text-sm font-medium mb-4">
                              {app}
                            </div>
                            <MarkdownRenderer content={appAdvice[app]} />
                          </div>
                        ) : isFetchingAdvice === app ? (
                          <div key={app} className="mb-8 p-6 bg-stone-50 rounded-xl border border-stone-200">
                            <p className="font-sans italic text-stone-600">The judge is considering your request for {app} advice...</p>
                          </div>
                        ) : null
                      ))}
                    </div>
                  )}
                </div>
              </div>
            </main>
          </motion.div>
        ) : (
          <motion.div 
            key="standard-view"
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            className="min-h-screen flex flex-col items-center py-12 px-4 sm:px-6 lg:px-8"
          >
            {/* Header */}
            <header className="text-center mb-12 w-full max-w-none px-4 md:px-12 flex flex-col items-center">
              <motion.div
                initial={{ opacity: 0, y: -20 }}
                animate={{ opacity: 1, y: 0 }}
                transition={{ duration: 0.6 }}
                className="w-full flex flex-col items-center"
              >
                <div className="flex justify-between w-full items-start mb-4">
                  <div className="w-10" />
                  <div className="inline-flex items-center justify-center w-16 h-16 rounded-full border border-black/10 bg-white shadow-sm">
                    <Camera className="w-8 h-8 text-stone-700" />
                  </div>
                  <button 
                    onClick={() => setShowHistory(!showHistory)}
                    className="p-3 rounded-full bg-white border border-stone-200 shadow-sm hover:bg-stone-50 transition-colors relative"
                    title="View Gallery"
                  >
                    <History className="w-5 h-5 text-stone-600" />
                    {history.length > 0 && (
                      <span className="absolute -top-1 -right-1 bg-stone-900 text-white text-[10px] w-5 h-5 rounded-full flex items-center justify-center border-2 border-[#f5f2ed]">
                        {history.length}
                      </span>
                    )}
                  </button>
                </div>
                <h1 className="text-5xl font-sans font-medium tracking-tight text-stone-900 mb-2">
                  The Judge's Eye
                </h1>
                <p className="text-stone-500 font-sans italic text-lg">
                  Constructive critiques for the amateur photographer
                </p>
              </motion.div>
            </header>

            <main className="w-full max-w-none px-4 md:px-12 relative">
              <AnimatePresence mode="wait">
                {showHistory ? (
                  <motion.div
                    key="history"
                    initial={{ opacity: 0, x: 20 }}
                    animate={{ opacity: 1, x: 0 }}
                    exit={{ opacity: 0, x: -20 }}
                    className="space-y-8"
                  >
                    <div className="flex items-center justify-between mb-6">
                      <h2 className="text-3xl font-sans font-medium text-stone-900">Your Gallery</h2>
                      <button 
                        onClick={() => setShowHistory(false)}
                        className="text-stone-500 hover:text-stone-900 flex items-center gap-1 font-sans italic"
                      >
                        <ChevronRight className="w-4 h-4 rotate-180" />
                        Back to Judge
                      </button>
                    </div>

                    {filteredHistory.length === 0 ? (
                      <div className="text-center py-20 bg-white rounded-[32px] border border-stone-100 shadow-sm">
                        <Search className="w-12 h-12 text-stone-200 mx-auto mb-4" />
                        <p className="text-stone-400 font-sans italic text-lg">No critiques found in this category.</p>
                      </div>
                    ) : (
                      <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
                        {filteredHistory.map((item) => (
                          <motion.div
                            layout
                            key={item.id}
                            onClick={() => loadFromHistory(item)}
                            className="bg-white rounded-3xl overflow-hidden shadow-sm border border-stone-100 group cursor-pointer hover:shadow-md transition-all"
                          >
                            <div className="aspect-video relative overflow-hidden">
                              <img src={item.image} className="w-full h-full object-cover group-hover:scale-105 transition-transform duration-500" referrerPolicy="no-referrer" />
                              <div className="absolute top-3 right-3 flex gap-2">
                                <div className="bg-white/90 backdrop-blur-sm px-3 py-1 rounded-full text-stone-900 font-sans font-bold text-sm shadow-sm">
                                  {item.score}/20
                                </div>
                                <button 
                                  onClick={(e) => deleteHistoryItem(item.id, e)}
                                  className="bg-red-500/90 backdrop-blur-sm p-1.5 rounded-full text-white opacity-0 group-hover:opacity-100 transition-opacity"
                                >
                                  <Trash2 className="w-3.5 h-3.5" />
                                </button>
                              </div>
                            </div>
                            <div className="p-5">
                              <p className="text-stone-600 text-xs font-sans italic">
                                {new Date(item.timestamp).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' })}
                              </p>
                            </div>
                          </motion.div>
                        ))}
                      </div>
                    )}
                  </motion.div>
                ) : !image ? (
                  <motion.div
                    key="upload"
                    initial={{ opacity: 0, scale: 0.95 }}
                    animate={{ opacity: 1, scale: 1 }}
                    exit={{ opacity: 0, scale: 0.95 }}
                    className="bg-white rounded-[32px] border-2 border-dashed border-stone-200 p-12 text-center shadow-sm hover:border-stone-400 transition-colors cursor-pointer group relative overflow-hidden"
                    onDragOver={onDragOver}
                    onDrop={onDrop}
                    onClick={() => fileInputRef.current?.click()}
                  >
                    <div className="relative z-10">
                      <div className="w-20 h-20 bg-stone-50 rounded-full flex items-center justify-center mx-auto mb-6 group-hover:scale-110 transition-transform duration-300">
                        <Upload className="w-10 h-10 text-stone-400 group-hover:text-stone-600" />
                      </div>
                      <h2 className="text-2xl font-sans font-medium text-stone-800 mb-2">
                        Submit your work
                      </h2>
                      <p className="text-stone-600 max-w-xs mx-auto">
                        Drag and drop your photograph here, or click to browse your files
                      </p>
                      <input
                        type="file"
                        ref={fileInputRef}
                        onChange={handleFileChange}
                        accept="image/*"
                        className="hidden"
                      />
                    </div>
                    <AppSelector className="mt-8" />
                  </motion.div>
                ) : (
                  <motion.div
                    key="preview"
                    initial={{ opacity: 0, y: 20 }}
                    animate={{ opacity: 1, y: 0 }}
                    exit={{ opacity: 0, y: -20 }}
                    className="space-y-8"
                  >
                    {/* Image Preview Card */}
                    <div className="bg-white rounded-[32px] overflow-hidden shadow-xl border border-black/5">
                      <div className="aspect-video relative group">
                        <img
                          src={image}
                          alt="Preview"
                          className="w-full h-full object-contain bg-stone-900"
                          referrerPolicy="no-referrer"
                        />
                        {!isAnalyzing && (
                          <div className="absolute inset-0 bg-black/40 opacity-0 group-hover:opacity-100 transition-opacity flex items-center justify-center">
                            <button 
                              onClick={reset}
                              className="bg-white/20 backdrop-blur-md text-white px-6 py-3 rounded-full border border-white/30 hover:bg-white/30 transition-colors flex items-center gap-2"
                            >
                              <RefreshCw className="w-4 h-4" />
                              Change Image
                            </button>
                          </div>
                        )}
                      </div>

                      {imageTitle && (
                        <div className="px-8 py-4 bg-stone-100 border-b border-stone-200 text-stone-900 text-base font-sans italic text-center font-medium">
                          {imageTitle}
                        </div>
                      )}

                      <div className="p-8">
                        <div className="flex flex-col items-center text-center">
                          <button
                            onClick={analyzeImage}
                            disabled={isAnalyzing}
                            className={cn(
                              "relative px-12 py-4 bg-stone-900 text-white rounded-full font-sans text-xl tracking-wide transition-all duration-300 flex items-center gap-3",
                              isAnalyzing ? "opacity-70 cursor-not-allowed" : "hover:bg-stone-800 hover:scale-105 active:scale-95"
                            )}
                          >
                            {isAnalyzing ? (
                              <>
                                <Loader2 className="w-6 h-6 animate-spin" />
                                The Judge is deliberating...
                              </>
                            ) : (
                              <>
                                <Award className="w-6 h-6" />
                                Request Critique
                              </>
                            )}
                          </button>
                          {error && (
                            <p className="mt-4 text-red-500 font-medium">{error}</p>
                          )}
                        </div>
                      </div>
                    </div>
                  </motion.div>
                )}
              </AnimatePresence>
            </main>

            {/* Footer */}
            <footer className="mt-20 text-stone-400 text-sm font-sans italic text-center">
              <p>The Judge's Eye critique created by Joe Houghton - <a href="https://www.houghtonphoto.com" target="_blank" rel="noopener noreferrer" className="text-stone-600 hover:text-stone-900 underline decoration-stone-300 underline-offset-4">www.houghtonphoto.com</a></p>
              <p className="mt-2 opacity-60">&copy; {new Date().getFullYear()} Professional feedback for every shutterbug.</p>
            </footer>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}
