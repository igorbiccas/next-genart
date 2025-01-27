'use client'

import React, { useState, useEffect } from 'react'
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Card, CardContent } from "@/components/ui/card"
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from "@/components/ui/tooltip"
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription, DialogTrigger } from "@/components/ui/dialog"
import { Switch } from "@/components/ui/switch"
import { WandIcon, RefreshCwIcon, MoonIcon, SunIcon, InstagramIcon, TrashIcon } from 'lucide-react'
import { motion, AnimatePresence } from 'framer-motion'
import Masonry from 'react-masonry-css'
import { useTheme } from 'next-themes'
import { HfInference } from "@huggingface/inference"

const HF_TOKEN = process.env.NEXT_PUBLIC_HF_TOKEN || "";
const hf = new HfInference(HF_TOKEN);

// Cache otimizado com limite de tamanho
const MAX_CACHE_SIZE = 100;
const promptCache = new Map<string, { prompt: string; timestamp: number }>();

// Limpa entradas antigas do cache
const cleanCache = () => {
  if (promptCache.size > MAX_CACHE_SIZE) {
    const entries = Array.from(promptCache.entries());
    entries.sort((a, b) => b[1].timestamp - a[1].timestamp);
    entries.slice(MAX_CACHE_SIZE).forEach(([key]) => promptCache.delete(key));
  }
};

async function query(data: { inputs: string }): Promise<Blob> {
  const maxRetries = 3;
  const baseDelay = 1000;
  const timeout = 30000; // 30 segundos timeout

  for (let attempt = 1; attempt <= maxRetries; attempt++) {
    try {
      const controller = new AbortController();
      const timeoutId = setTimeout(() => controller.abort(), timeout);

      const response = await fetch(
        "https://api-inference.huggingface.co/models/black-forest-labs/FLUX.1-schnell",
        {
          headers: {
            Authorization: `Bearer ${HF_TOKEN}`,
            "Content-Type": "application/json",
          },
          method: "POST",
          body: JSON.stringify(data),
          signal: controller.signal,
        }
      );

      clearTimeout(timeoutId);

      if (!response.ok) {
        const errorDetails = await response.text();
        if (response.status === 503 || response.status === 429) {
          const delay = baseDelay * Math.pow(2, attempt - 1);
          await new Promise(resolve => setTimeout(resolve, delay));
          continue;
        }
        throw new Error(`Erro na consulta ao modelo: ${response.statusText} - ${errorDetails}`);
      }

      return await response.blob();
    } catch (error) {
      if (error instanceof Error) {
        if (error.name === 'AbortError') {
          throw new Error('A requisição excedeu o tempo limite');
        }
        if (attempt === maxRetries) throw error;
      }
      const delay = baseDelay * Math.pow(2, attempt - 1);
      await new Promise(resolve => setTimeout(resolve, delay));
    }
  }
  throw new Error('Número máximo de tentativas excedido');
}

async function queryPromptEnhancement(userPrompt: string): Promise<string> {
  // Verifica cache primeiro
  const cached = promptCache.get(userPrompt);
  if (cached) return cached.prompt;

  try {
    const enhancedPrompt = await Promise.race([
      new Promise<string>(async (resolve) => {
        let result = "";
        const stream = await hf.chatCompletionStream({
          model: "Qwen/Qwen2-VL-7B-Instruct",
          messages: [
            {
              role: "system",
              content: "You are an image prompt artist. Your task is to make a visual description in English based on the given text. Only provide the image description, without any additional text or explanations."
            },
            {
              role: "user",
              content: `Create an image description in english inspired by this text: "${userPrompt}"`
            }
          ],
          provider: "hf-inference",
          max_tokens: 100,
          temperature: 0.8,
          top_p: 0.9
        });

        for await (const chunk of stream) {
          if (chunk.choices?.[0]?.delta?.content) {
            result += chunk.choices[0].delta.content;
          }
        }
        resolve(result.trim());
      }),
      new Promise<string>((_, reject) => 
        setTimeout(() => reject(new Error('Timeout no aprimoramento do prompt')), 10000)
      )
    ]);

    if (enhancedPrompt) {
      promptCache.set(userPrompt, { prompt: enhancedPrompt, timestamp: Date.now() });
      cleanCache();
      return enhancedPrompt;
    }

    return userPrompt;
  } catch (error) {
    console.error('Erro ao aprimorar o prompt:', error);
    return userPrompt;
  }
}

interface HistoryItem {
  id: string
  url: string
  prompt: string
  timestamp: number
  generationTime?: number // Tempo de geração em segundos
}

async function blobToBase64(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onloadend = () => resolve(reader.result as string);
    reader.onerror = reject;
    reader.readAsDataURL(blob);
  });
}

export default function GenArt() {
  const [prompt, setPrompt] = useState('')
  const [enhancePrompt, setEnhancePrompt] = useState(true)
  const [imageHistory, setImageHistory] = useState<HistoryItem[]>([])
  const [isLoading, setIsLoading] = useState(false)
  const [currentImage, setCurrentImage] = useState<HistoryItem | null>(null)
  const [activeGenerations, setActiveGenerations] = useState(0)
  const [generationTimes, setGenerationTimes] = useState<{[key: string]: number}>({})
  const { theme, setTheme } = useTheme()
  const [error, setError] = useState<string | null>(null);
  const [generationComplete, setGenerationComplete] = useState(false);

  useEffect(() => {
    const storedHistory = localStorage.getItem('imageHistory')
    if (storedHistory) {
      try {
        setImageHistory(JSON.parse(storedHistory))
      } catch (error) {
        console.error('Error parsing stored history:', error)
        localStorage.removeItem('imageHistory')
      }
    }
    const storedEnhancePrompt = localStorage.getItem('enhancePrompt')
    if (storedEnhancePrompt !== null) {
      setEnhancePrompt(storedEnhancePrompt === 'true')
    }
  }, [])

  const updateHistory = (newItem: HistoryItem) => {
    const updatedHistory = [newItem, ...imageHistory.slice(0, 14)]
    setImageHistory(updatedHistory)
    localStorage.setItem('imageHistory', JSON.stringify(updatedHistory))
  }

  const deleteHistoryItem = (id: string) => {
    const updatedHistory = imageHistory.filter(item => item.id !== id)
    setImageHistory(updatedHistory)
    localStorage.setItem('imageHistory', JSON.stringify(updatedHistory))
  }

  const generateImage = async () => {
    if (!prompt.trim()) {
      setError('Por favor, insira um prompt.');
      return;
    }

    if (activeGenerations >= 2) {
      setError('Já existem duas gerações em andamento. Aguarde uma delas terminar.');
      return;
    }

    setError(null);
    const generationId = crypto.randomUUID();
    const startTime = Date.now();
    
    setActiveGenerations(prev => prev + 1);
    setIsLoading(true);
    setGenerationComplete(false);

    const timeInterval = setInterval(() => {
      setGenerationTimes(prev => ({
        ...prev,
        [generationId]: (Date.now() - startTime) / 1000
      }));
    }, 100);

    try {
      // Processamento em paralelo do prompt e preparação da geração
      const [finalPrompt] = await Promise.all([
        enhancePrompt ? queryPromptEnhancement(prompt) : Promise.resolve(prompt)
      ]);

      const response = await query({ inputs: finalPrompt });
      const base64Image = await blobToBase64(response);
      const generationTime = (Date.now() - startTime) / 1000;

      const newItem = {
        id: generationId,
        url: base64Image,
        prompt: finalPrompt,
        timestamp: Date.now(),
        generationTime
      };

      updateHistory(newItem);
      setCurrentImage(newItem);
      setPrompt('');
      setGenerationComplete(true);
    } catch (error) {
      console.error('Erro na geração:', error);
      let errorMessage = 'Ocorreu um erro na geração. ';
      
      if (error instanceof Error && error.message.includes('tempo limite')) {
        errorMessage += 'A requisição demorou muito. ';
      } else if (error instanceof Error && error.message.includes('máximo de tentativas')) {
        errorMessage += 'O servidor está sobrecarregado. ';
      }
      
      errorMessage += 'Por favor, tente novamente em alguns instantes.';
      setError(errorMessage);
    } finally {
      clearInterval(timeInterval);
      setGenerationTimes(prev => {
        const newTimes = { ...prev };
        delete newTimes[generationId];
        return newTimes;
      });
      setActiveGenerations(prev => prev - 1);
      setIsLoading(false);
    }
  };

  // Limpa o cache quando o componente é desmontado
  useEffect(() => {
    return () => {
      promptCache.clear();
    };
  }, []);

  const clearHistory = () => {
    if (confirm('Tem certeza de que deseja limpar o histórico?')) {
      setImageHistory([])
      localStorage.removeItem('imageHistory')
    }
  }

  const toggleTheme = () => {
    setTheme(theme === 'dark' ? 'light' : 'dark')
  }

  return (
    <div className="min-h-screen flex flex-col">
      <div className="flex-grow container mx-auto px-4 py-8">
        <div className="flex justify-between items-center mb-8">
          <motion.h1 
            className="text-4xl font-bold text-gray-800 dark:text-gray-200"
            initial={{ opacity: 0, y: -20 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.5 }}
          >
            genIArt
          </motion.h1>
          <TooltipProvider>
            <Tooltip>
              <TooltipTrigger asChild>
                <Button variant="outline" size="icon" onClick={toggleTheme}>
                  {theme === 'dark' ? <SunIcon className="h-[1.2rem] w-[1.2rem]" /> : <MoonIcon className="h-[1.2rem] w-[1.2rem]" />}
                </Button>
              </TooltipTrigger>
              <TooltipContent>
                <p>{theme === 'dark' ? 'Ativar modo claro' : 'Ativar modo escuro'}</p>
              </TooltipContent>
            </Tooltip>
          </TooltipProvider>
        </div>
        
        <div className="max-w-2xl mx-auto mb-8">
          <div className="flex flex-col sm:flex-row items-center space-y-2 sm:space-y-0 sm:space-x-2 mb-4">
            <Input
              type="text"
              value={prompt}
              onChange={(e) => setPrompt(e.target.value)}
              placeholder="Imagine sua imagem aqui"
              className="flex-grow bg-white dark:bg-gray-800 border-gray-300 dark:border-gray-700"
              onKeyPress={(e) => e.key === 'Enter' && generateImage()}
              disabled={activeGenerations >= 2}
            />
            <div className="flex items-center space-x-2">
              <TooltipProvider>
                <Tooltip>
                  <TooltipTrigger asChild>
                    <div className="flex items-center">
                      <Switch
                        checked={enhancePrompt}
                        onCheckedChange={() => {
                          setEnhancePrompt(!enhancePrompt)
                          localStorage.setItem('enhancePrompt', (!enhancePrompt).toString())
                        }}
                      />
                      <span className="ml-2 text-sm">Aprimorar prompt</span>
                    </div>
                  </TooltipTrigger>
                  <TooltipContent>
                    <p>Usar IA para melhorar a descrição da imagem</p>
                  </TooltipContent>
                </Tooltip>
              </TooltipProvider>
              
              <Button 
                onClick={generateImage} 
                disabled={activeGenerations >= 2 || !prompt.trim()}
                className="w-[120px] h-[40px] relative bg-gradient-to-r from-blue-600 to-purple-600 hover:from-blue-700 hover:to-purple-700 text-white"
              >
                <div className="flex items-center justify-center w-full">
                  {isLoading && !generationComplete ? (
                    <>
                      <RefreshCwIcon className="h-4 w-4 animate-spin mr-2" />
                      <span className="text-sm">
                        {Object.values(generationTimes).map(time => time.toFixed(1))}s
                      </span>
                    </>
                  ) : (
                    <>
                      <WandIcon className="h-4 w-4 mr-2" />
                      <span>Gerar</span>
                    </>
                  )}
                </div>
              </Button>
            </div>
          </div>
          
          {error && (
            <div className="text-red-500 dark:text-red-400 text-sm text-center mb-4">
              {error}
            </div>
          )}
          
          {activeGenerations > 0 && (
            <div className="text-sm text-gray-500 dark:text-gray-400 text-center mb-4">
              Gerações ativas: {activeGenerations}/2
            </div>
          )}

          <AnimatePresence>
            {currentImage && (
              <motion.div
                initial={{ opacity: 0, scale: 0.9 }}
                animate={{ opacity: 1, scale: 1 }}
                exit={{ opacity: 0, scale: 0.9 }}
                transition={{ duration: 0.3 }}
              >
                <Card className="mb-8 overflow-hidden bg-white dark:bg-gray-800">
                  <CardContent className="p-0 relative">
                    <img src={currentImage.url} alt="Imagem gerada" className="w-full h-auto" />
                    <div className="absolute bottom-0 left-0 right-0 bg-black/50 p-4">
                      <p className="text-sm text-white">{currentImage.prompt}</p>
                    </div>
                  </CardContent>
                </Card>
              </motion.div>
            )}
          </AnimatePresence>
        </div>

        <div className="mb-4 flex justify-between items-center">
          <h2 className="text-xl font-semibold text-gray-800 dark:text-gray-200">Histórico de Imagens</h2>
          <Button variant="outline" size="icon" onClick={clearHistory} className="bg-white dark:bg-gray-800 hover:bg-gray-100 dark:hover:bg-gray-700">
            <RefreshCwIcon className="h-4 w-4" />
          </Button>
        </div>

        <Masonry
          breakpointCols={{
            default: 4,
            1100: 3,
            700: 2,
            500: 1
          }}
          className="flex w-auto -ml-4"
          columnClassName="pl-4 bg-clip-padding"
        >
          {imageHistory.map((item) => (
            <Dialog key={item.id}>
              <DialogTrigger asChild>
                <Card className="mb-4 cursor-pointer overflow-hidden transition-transform hover:scale-105 bg-white dark:bg-gray-800 group relative">
                  <CardContent className="p-0">
                    <img src={item.url} alt={item.prompt} className="w-full h-auto" />
                    <div className="absolute inset-0 bg-black/0 group-hover:bg-black/30 transition-all duration-200">
                      <Button
                        variant="destructive"
                        size="icon"
                        className="absolute top-2 right-2 opacity-0 group-hover:opacity-100 transition-opacity"
                        onClick={(e) => {
                          e.stopPropagation()
                          if (confirm('Tem certeza que deseja excluir esta imagem?')) {
                            deleteHistoryItem(item.id)
                          }
                        }}
                      >
                        <TrashIcon className="h-4 w-4" />
                      </Button>
                    </div>
                  </CardContent>
                </Card>
              </DialogTrigger>
              <DialogContent className="max-w-3xl">
                <DialogHeader>
                  <DialogTitle className="text-gray-800 dark:text-gray-200">
                    Imagem Gerada
                  </DialogTitle>
                  <DialogDescription>
                    {new Date(item.timestamp).toLocaleDateString('pt-BR', {
                      day: '2-digit',
                      month: '2-digit',
                      year: 'numeric',
                      hour: '2-digit',
                      minute: '2-digit'
                    })}
                  </DialogDescription>
                </DialogHeader>
                <img src={item.url} alt={item.prompt} className="w-full h-auto rounded-lg" />
                <p className="mt-4 text-gray-600 dark:text-gray-400">{item.prompt}</p>
              </DialogContent>
            </Dialog>
          ))}
        </Masonry>
      </div>

      <footer className="mt-auto py-4 text-center text-sm text-gray-600 dark:text-gray-400">
        <a href="https://www.instagram.com/flowcorp.br" target="_blank" rel="noopener noreferrer" className="inline-flex items-center justify-center mb-2 hover:text-gray-800 dark:hover:text-gray-200 transition-colors">
          <InstagramIcon className="h-4 w-4" />
        </a>
        <p>© 2025 Flow</p>
      </footer>
    </div>
  )
}

