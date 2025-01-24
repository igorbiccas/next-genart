'use client'

import React, { useState, useEffect } from 'react'
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Card, CardContent } from "@/components/ui/card"
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from "@/components/ui/tooltip"
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogTrigger, DialogDescription } from "@/components/ui/dialog"
import { Switch } from "@/components/ui/switch"
import { WandIcon, PaintbrushIcon, RefreshCwIcon, MoonIcon, SunIcon, InstagramIcon, TrashIcon } from 'lucide-react'
import { motion, AnimatePresence } from 'framer-motion'
import Masonry from 'react-masonry-css'
import { useTheme } from 'next-themes'

const HF_TOKEN = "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"

async function query(data: { inputs: string }) {
  try {
    const response = await fetch(
      "https://api-inference.huggingface.co/models/black-forest-labs/FLUX.1-schnell",
      {
        headers: {
          Authorization: `Bearer ${HF_TOKEN}`,
          "Content-Type": "application/json",
        },
        method: "POST",
        body: JSON.stringify(data),
      }
    );

    if (!response.ok) {
      throw new Error(`Erro na consulta ao modelo de geração de imagens: ${response.statusText}`);
    }

    return await response.blob();
  } catch (error) {
    console.error('Erro ao consultar o modelo:', error);
    throw new Error('Erro ao consultar o modelo de geração de imagens. Tente novamente mais tarde.');
  }
}

async function queryPromptEnhancement(userPrompt: string) {
  const response = await fetch(
    "https://api-inference.huggingface.co/models/Qwen/Qwen2.5-72B-Instruct",
    {
      headers: {
        Authorization: `Bearer ${HF_TOKEN}`,
        "Content-Type": "application/json",
      },
      method: "POST",
      body: JSON.stringify({
        inputs: `<|im_start|>system
You are a creative image prompt generator artist. Your task is to transform the provided text into a creative description in English. Only provide the image description, without any additional text or explanations.
<|im_end|>
<|im_start|>user
Create a concise creative image generation prompt inspired on this text: "${userPrompt}". 
<|im_end|>`,
        parameters: {
          max_new_tokens: 150,
          temperature: 0.9,
          top_p: 0.95,
          return_full_text: false
        }
      }),
    }
  );

  if (!response.ok) {
    throw new Error('Error querying the prompt enhancement model');
  }

  const result = await response.json();

  // Extract only the text from the response, removing any additional formatting
  let enhancedPrompt = Array.isArray(result) ? result[0]?.generated_text : result.generated_text || '';
  
  // Remove any additional text that is not the description
  enhancedPrompt = enhancedPrompt
    .replace(/<\|im_start\|>[\s\S]*?<\|im_end\|>/g, '') // Remove model markers
    .replace(/^(Here's|Here is|I've created|I have created|Enhanced prompt:|Prompt:|Generated prompt:)/i, '')
    .trim();

  // If the prompt is empty after cleaning, return the original prompt
  return enhancedPrompt || userPrompt;
}

interface HistoryItem {
  id: string
  url: string
  prompt: string
  timestamp: number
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
  const { theme, setTheme } = useTheme()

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
      alert('Por favor, insira um prompt.')
      return
    }

    setIsLoading(true)
    try {
      let finalPrompt = prompt
      if (enhancePrompt) {
        finalPrompt = await queryPromptEnhancement(prompt)
      }
      const response = await query({ inputs: finalPrompt })
      const base64Image = await blobToBase64(response)
      const newItem = {
        id: crypto.randomUUID(),
        url: base64Image,
        prompt: finalPrompt,
        timestamp: Date.now()
      }
      updateHistory(newItem)
      setCurrentImage(newItem)
    } catch (error) {
      console.error('Erro:', error);
      const errorMessage = error instanceof Error ? error.message : 'Erro ao gerar a imagem. Por favor, tente novamente.';
      alert(errorMessage);
    } finally {
      setIsLoading(false)
      setPrompt('')
    }
  }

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
            GenArt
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
                      <WandIcon className="h-4 w-4 ml-2" />
                    </div>
                  </TooltipTrigger>
                  <TooltipContent>
                    <p>{enhancePrompt ? 'Desativar' : 'Ativar'} aprimoramento de prompt</p>
                  </TooltipContent>
                </Tooltip>
              </TooltipProvider>
              <Button onClick={generateImage} disabled={isLoading} className="bg-blue-600 hover:bg-blue-700 text-white dark:bg-blue-500 dark:hover:bg-blue-600">
                {isLoading ? (
                  <div className="animate-spin rounded-full h-5 w-5 border-b-2 border-white"></div>
                ) : (
                  <>
                    <PaintbrushIcon className="h-4 w-4 mr-2" />
                    Gerar
                  </>
                )}
              </Button>
            </div>
          </div>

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

