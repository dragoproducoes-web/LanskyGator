# LanskyGator
**Filtros para escutar o planeta.**

Instrumento original de processamento eletroacústico inspirado em princípios publicamente documentados em torno de *Night Traffic*, de Paul Lansky. Não reproduz a obra nem presume conhecer o patch original.

## Protótipo 01
- Importação e reprodução de áudio por arquivo.
- Captura de microfone em tempo real.
- Um único motor DSP / AudioWorklet compartilhado pelos dois modos.
- Banco de filtros em pente *feedforward* com atraso fracionário por interpolação Lagrange de quatro pontos.
- Notas, oitavas, acordes comuns e seleção personalizada de classes de altura.
- Ressonância, dry/wet, transição entre bancos harmônicos e gráfico estimado de resposta em frequência.
- Gravação do barramento processado e download no formato disponível no navegador.

## Como testar localmente
Requer Node.js 22 ou superior.

```bash
# Os arquivos de aplicação estão no pacote .build/source-parts (reconstruído pelo workflow)
npm test
python3 -m http.server 8000
```

Na publicação, abra a URL do GitHub Pages. Para usar o microfone em desenvolvimento, use `localhost`; em produção, HTTPS é obrigatório. A captura pede permissão do navegador.

## Limites desta primeira versão
- A gravação usa MediaRecorder: codec e contêiner dependem do navegador. WAV/PCM ainda não está implementado.
- Arquivos são reproduzidos em tempo real pelo AudioWorklet; renderização offline ainda não está implementada.
- Não há progressões harmônicas temporizadas nem automação por envelope nesta entrega.
- O interpolador Lagrange é uma primeira solução de atraso fracionário; a qualidade ainda precisa de medição espectral e teste auditivo em diferentes taxas de amostragem.
- A latência e a compatibilidade precisam ser testadas em aparelhos reais, especialmente Safari no iPhone.

## Segurança
No modo de microfone, use fones de ouvido, comece com volume baixo e evite monitorar por alto-falantes próximos para reduzir risco de realimentação acústica.

## Engenharia
- Projeto e implementação independentes.
- O código não copia áudio, partitura ou patch proprietário de *Night Traffic*.
- Testes automatizados do núcleo DSP: `npm test`.
- Plano e especificação de implementação: `docs/LANSKYGATOR_MASTER_PROMPT.md`.
