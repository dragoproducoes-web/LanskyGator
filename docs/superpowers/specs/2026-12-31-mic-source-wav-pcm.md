# Gravação da fonte original em WAV PCM

**Status:** aprovado para implementação em 31/12/2026.

## Objetivo

Permitir que o usuário grave a entrada do microfone antes dos filtros do LanskyGator, salve essa fonte em WAV PCM de 24 bits sem compressão e depois carregue esse mesmo áudio no modo Arquivo para processamento pelo motor DSP já existente.

## Comportamento e limites

- A captura é feita no AudioWorklet a partir do sinal de entrada, antes de `CombResonatorBank`.
- “Original” significa o sinal PCM entregue pelo navegador ao Web Audio, antes do DSP do LanskyGator. Não se promete captura ADC bit-perfect nem ausência absoluta de processamento do sistema operacional ou hardware.
- Preservar a taxa de amostragem do AudioContext e a quantidade real de canais fornecida ao worklet (mono ou estéreo).
- Exportar RIFF/WAVE, formato PCM inteiro, 24 bits, little-endian, sem compressão.
- A gravação da fonte é independente da gravação atual do barramento processado; ambas podem coexistir.
- O comando de parada do worklet deve ser confirmado antes de encerrar as tracks do microfone. O ACK é enviado após desabilitar a captura; mensagens de blocos anteriores, vindas da mesma porta, são processadas em ordem.
- Parar o microfone enquanto a captura original está ativa deve finalizar e disponibilizar o WAV automaticamente.
- Depois de gravada, a fonte pode ser carregada no modo Arquivo sem criar outro motor de áudio.
- A captura só deve enviar cópias quando estiver ativa. Os buffers enviados ao thread principal são transferidos, não clonados.
- Captura vazia ou formato inválido não deve produzir um WAV falso ou malformado.

## API planejada

`WavPcmRecorder` em `src/wav-pcm.js`:
- `start(sampleRate)`
- `append(channels)`, em que channels é um array de um ou dois Float32Array com o mesmo número de frames.
- `finish()` retorna `{ blob, sampleRate, channels, frames, duration }`.
- `cancel()`

`AudioEngine`:
- `startSourceRecording()` exige microfone ativo.
- `stopSourceRecording()` resolve com os dados da captura e chama `onSourceRecordingReady`.
- `stopInput()` passa a ser assíncrono e finaliza a captura original antes de parar as tracks.
- `loadFile(file, displayName?)` também aceita Blob para carregar a fonte capturada diretamente no pipeline existente.

## Interface

No painel Escuta ao vivo, acrescentar controle separado “Gravar fonte original”, estado visual/descrição, link “Baixar WAV original” e ação “Processar fonte agora”. A gravação processada existente permanece inalterada e claramente identificada como resultado do DSP.

## Validação

- Testes Node para campos RIFF/WAVE, PCM24 little-endian, interleaving mono/estéreo, quantização, clipping, valores não finitos, contagem de frames e condições inválidas.
- Teste de AudioWorklet com ambiente mockado para provar que os blocos enviados para gravação são cópias do sinal de entrada pré-DSP.
- Teste de AudioEngine para provar que `stopInput()` aguarda o ACK/finalização da gravação antes de interromper as tracks.
- Executar a suíte e as verificações de sintaxe na branch.
- Safari iOS em aparelho físico permanece validação manual obrigatória antes de declarar compatibilidade validada.
