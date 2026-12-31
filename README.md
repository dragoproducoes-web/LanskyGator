# LanskyGator
**Filtros para escutar o planeta.**

Instrumento original de processamento eletroacústico inspirado em princípios publicamente documentados em torno de *Night Traffic*, de Paul Lansky. Não reproduz a obra nem presume conhecer o patch original.

## Protótipo 01
- Importação e reprodução de arquivos de áudio através do motor DSP.
- Captura de microfone em tempo real, com monitoramento pelo mesmo motor DSP.
- Gravação independente da **fonte original do microfone, pré-DSP**, em WAV PCM inteiro de 24 bits, mono ou estéreo conforme os canais recebidos.
- Download e carregamento da fonte WAV gravada no modo Arquivo, para processamento pelo mesmo motor DSP.
- Gravação independente da **saída processada, pós-DSP**, usando o formato suportado pelo navegador.
- Banco de filtros em pente *feedforward* com atraso fracionário por interpolação Lagrange de quatro pontos.
- Notas, oitavas, acordes comuns e seleção personalizada de classes de altura.
- Ressonância, dry/wet, transição entre bancos harmônicos e gráfico estimado de resposta em frequência.

## Como testar localmente
Requer Node.js 22 ou superior.

```bash
npm test
python3 -m http.server 8000
```

Na publicação, abra a URL do GitHub Pages. Para usar o microfone em desenvolvimento, use `localhost`; em produção, HTTPS é obrigatório. A captura pede permissão do navegador.

## Limites desta primeira versão
- A fonte WAV é o sinal PCM entregue pelo navegador ao Web Audio antes dos filtros do LanskyGator. Isso não garante captura bit-perfect do conversor ADC nem exclui processamento feito pelo sistema operacional, driver ou hardware.
- A gravação do resultado processado usa MediaRecorder; codec e contêiner dependem do navegador.
- Arquivos são reproduzidos em tempo real pelo AudioWorklet; renderização offline ainda não está implementada.
- Não há progressões harmônicas temporizadas nem automação por envelope nesta entrega.
- O interpolador Lagrange é uma primeira solução de atraso fracionário; a qualidade ainda precisa de medição espectral e teste auditivo em diferentes taxas de amostragem.
- A latência e a compatibilidade precisam ser testadas em aparelhos reais, especialmente Safari no iPhone.

## Segurança
No modo de microfone, use fones de ouvido, comece com volume baixo e evite monitorar por alto-falantes próximos para reduzir risco de realimentação acústica.

## Engenharia
- Projeto e implementação independentes.
- O código não copia áudio, partitura ou patch proprietário de *Night Traffic*.
- Testes automatizados: `npm test`.
- Plano e especificação de implementação: `docs/LANSKYGATOR_MASTER_PROMPT.md`.
