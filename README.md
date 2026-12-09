# Simulador 3D — Wetland Construída com Escoamento Serpentino e Descolmatação Pneumática

Simulação web 3D interativa desenvolvida para apresentação acadêmica na **Universidade Tecnológica Federal do Paraná (UTFPR) — Câmpus Medianeira** (*Engenharia Ambiental e Sanitária — Gestão de Projetos Ambientais e Sanitários*).

**Autores:** Lucas Leite da Rocha & Nayara Oliveira Euzebio (2026)

## Acesso Online (GitHub Pages)
https://lukasroc1.github.io/wetland-simulacao-web/

## Recursos da Simulação
- Modelo 3D interativo em Three.js com 3 canais longitudinais interligados e chicanas transversais alternadas em "S"
- Linhas de corrente CFD (escala de Velocidade $V_y$, DBO e Oxigênio Dissolvido)
- Rede de aeração forçada de fundo com orifícios a 45° (27 mm) e disparo de pulso pneumático
- Colunas verticais de purga e 4 registros de esfera DN 20 (modo operação vs. modo purga sem escavação)
- Alimentação híbrida: entrada subsuperficial de base + 15 bicos espargidores de 2 fluidos + ramal externo azul de recirculação
- Telemetria e gráficos em tempo real ($K_s$, porosidade $\varepsilon$, TDH, TAH, TAO, DBO, SST, $\text{NH}_4^+$, OD, risco de $\text{H}_2\text{S}$ e CONAMA 430/2011)

## Executar localmente
```bash
npm install
npm run dev
```
