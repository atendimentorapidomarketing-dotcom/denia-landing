# DENIA Google Intelligence — diagnóstico antes de implementar

Data: 02/12/2026 · Base: leitura do código (`src/google.js`, ~1.900 linhas; `public/assets/js/app.js`, página Google) e dos testes automáticos.
Não foi conferido com uma conta Google real conectada; os itens "funciona" abaixo significam "implementado e coberto por teste ou por uso no painel".

## 1. O que já existe

| Área | O que tem hoje | Onde |
|---|---|---|
| Conexão | OAuth do Google, renovação de token, várias contas e perfis, desconectar/tirar da lista, verificação da conexão real | `rotasGoogle`, `tokenDa`, `verificarContasGoogle` |
| Desempenho | API oficial de performance (`fetchMultiDailyMetricsTimeSeries`) com as **4 origens de impressão** (Pesquisa/Maps × celular/computador), cliques no site, ligações, rotas, conversas, reservas, pedidos e cardápio | `serieDoPeriodo`, `desempenhoDoPeriodo` |
| Histórico | 18 meses dia a dia em cache (6 h), semanas gravadas no banco | `graficosDoPerfil`, `gravarSemanas`, `plt_mk_metricas` |
| Palavras-chave | `searchkeywords` por mês, com limite/valor aproximado do Google | `palavrasDoPeriodo` |
| Avaliações | Sincronização paginada, resposta com IA, aprovação, publicação, triagem de 1★, análise de sentimento, avaliação que **sumiu** é marcada (`removida_ms`), link e mapa para pedir avaliação | `sincronizarAvaliacoes`, `responderAvaliacaoGoogle` |
| Perfil | Edição do perfil, fotos, checagem de campos (situação e checagem), feriados nacionais | `checagemDoPerfil`, `situacaoDoPerfil` |
| Posts | Criar, agendar, aprovar, publicar no perfil e confirmar no Google (LIVE) | `publicarGoogle`, `conferirPostGoogle` |
| Multiempresas | Visão geral de todos os perfis, relatório PDF por perfil com envio automático por e-mail | `google/visao`, `relatorioPdfDoPerfil` |
| SEO orgânico | Search Console: consultas, páginas, oportunidades, inspeção de URL e sitemap | `searchConsole`, `google/sc/*` |
| Google Ads | Contas, relatório (GAQL) e alterações básicas | `relatorioAds`, `alterarAds` |
| Concorrentes | Busca por Places API (nota, avaliações, categoria, site, horário) | `buscarConcorrentes`, `google/concorrentes` |
| Posição local | **GeoGrid** com agendamento (mapa em grade com cores e números) | `rodarGeogrid`, `geogridAgendados` |
| Alertas | Vigia de perfis (problemas de acesso e mudanças) e avisos no celular | `vigiarPerfis`, `problemasAbertos` |
| Pré-análise e prospecção | Buscar empresas, mapa de calor, proposta | `google/empresas`, `google/pre-analise`, `google/proposta` |
| Gráficos | Feitos à mão em SVG (colunas, linha com comparação, barras), **sem biblioteca** | `graficoColunas`, `graficoLinha` |
| IA | A DENIA por voz já lê o Google (`google_resumo`), atualiza, responde avaliações e gera relatório | ferramentas da voz ao vivo |

## 2. O que precisa ser corrigido ou conferido
1. **Conferir com perfil real**: totais por origem e a soma das 4 origens contra o painel do Google (atraso de 2 a 3 dias da API).
2. **Períodos incompletos**: marcar nos gráficos os dias ainda não publicados pelo Google e comparações com quantidade diferente de dias.
3. **Linguagem dos números**: "impressões" não são pessoas; "clique para ligar" não é ligação atendida; "rota" não é visita. Revisar textos e PDF.
4. **Taxa de interação**: mostrar como métrica calculada pela DENIA (interações ÷ impressões), não como conversão do Google.
5. **Tradução**: as telas do Google ainda não estavam traduzidas (corrigido neste pacote: tradução na hora).

## 3. O que ainda não existe
- Dashboard executivo único com **valor atual, anterior, variação absoluta e % e tendência** em todos os indicadores.
- **Simulador de reputação** (quantas 5★ para chegar a 4,8 / 4,9; impacto de uma 1★; média real × nota arredondada).
- **Taxa de resposta e tempo médio de resposta** das avaliações (o dado já está no banco; falta calcular e mostrar).
- **DENIA Profile Health 0–100** com critérios transparentes e prioridades (a checagem já existe, falta a nota e a classificação).
- Comparação livre de 2+ períodos com agregação semanal/mensal/trimestral/anual.
- Ranking e comparação lado a lado de todos os perfis (maior crescimento, melhor reputação, mais rotas…).
- Classificação das palavras-chave (marca × genérica, serviço, bairro, intenção) com IA.
- Temas das avaliações (preço, prazo, atendimento, limpeza…) e nuvens de palavras.
- Exportar gráficos em PNG/SVG e dados em CSV/Excel; personalizar e reorganizar o dashboard; modelos de dashboard.
- Google Analytics 4, PageSpeed Insights, funil comercial (Google → WhatsApp → orçamento → venda) com UTM.
- Projeções com intervalo de incerteza.

## 4. O que pode ser reaproveitado
Toda a coleta (performance, palavras, avaliações, Search Console, Ads, Places, GeoGrid), o cache `plt_mk_google_cache`, as tabelas de avaliações e métricas, o PDF, a vigia de perfis, as ferramentas da voz ao vivo, o CRM/atendimentos e o financeiro (para o funil comercial).

## 5. Dependências e custos

| Recurso | Precisa de | Custo |
|---|---|---|
| Dashboard, comparações, ranking, simulador, Profile Health, taxa/tempo de resposta, exportações | Dados que já coletamos | **Zero** |
| Biblioteca de gráficos | Apache ECharts (código aberto, ~1 MB, carregado só nas telas de gráfico) | **Zero** |
| Temas de avaliações e classificação de palavras com IA | Modelo barato (gpt-5-mini), em lote, uma vez por avaliação/palavra | Centavos por perfil/mês |
| Google Analytics 4 e PageSpeed | Ativar as APIs no mesmo projeto Google (gratuitas dentro da cota) | **Zero** |
| Funil comercial | UTM nos links do perfil + origem já registrada no CRM | **Zero** |
| Concorrentes e GeoGrid | Places API (já usada) | Pago por consulta no Google Cloud (há crédito mensal grátis); manter agendamentos com limite por plano |
| Posição local por fornecedor externo | Contratação (não fazer sem autorização) | Pago |

## 6. Ordem recomendada
1. **Base de dados confiável**: conferir números com perfil real; marcar dias incompletos; ajustar textos (impressões ≠ pessoas etc.).
2. **Dashboard executivo + comparação de períodos + ranking de perfis** (zero custo), com ECharts.
3. **Reputação**: taxa e tempo de resposta, simulador, histograma de estrelas, avaliações que sumiram em destaque.
4. **DENIA Profile Health** (nota 0–100 transparente) e alertas por impacto.
5. **IA**: temas das avaliações, classificação das palavras, "pergunte ao Google da DENIA" gerando gráficos.
6. **Exportações** (PNG/CSV/Excel) e **dashboards personalizáveis**.
7. **Expansão**: GA4, PageSpeed, funil comercial com UTM, projeções.

Cada etapa só conta como pronta com dados reais, backend, filtros, testes e funcionando no celular e nos dois temas.
