# Changelog — DENIA Engine

## Plataforma 3.139.0 (motor 34.71.0)
- Os botões "Conectar por coexistência" e "Conectar um número novo" aparecem sempre. Sem a ativação, em vez de não fazer nada, explicam o que falta e levam a administradora geral ao quadro "Falta ativar a conexão pelo Facebook" (destacado), com o passo a passo da Meta for Developers.

## Plataforma 3.138.0 (motor 34.71.0)
- Corrigido: clicar em "Conectar por coexistência" não fazia nada. A janela flutuante do Facebook (SDK) dependia de o site estar liberado no "Login com o SDK do JavaScript" do app da Meta e podia ser bloqueada como pop-up sem aviso. Agora a página vai até a Meta e volta sozinha, pelo mesmo endereço já liberado na conexão do Instagram/Facebook (/api/meta/retorno). Na volta, a DENIA descobre a conta e o número liberados, assina o webhook, traz contatos e histórico (coexistência) e mostra "WhatsApp conectado".

## Plataforma 3.137.0 (motor 34.71.0)
- WhatsApp → "Conectar: IA ou chatbot" ganhou o cartão "Como conectar o número" com duas opções claras: **Coexistência — igual à Central** (o número continua no app WhatsApp Business do celular; a equipe responde por lá e a DENIA pausa naquela conversa) e **Número novo só para a DENIA**.
- A administradora geral ativa a conexão pelo Facebook no próprio painel, colando o ID da configuração do Cadastro incorporado da Meta (não precisa mais mexer no servidor). Vale para todas as empresas.

## Plataforma 3.136.0 (motor 34.71.0)
- A escolha entre **IA** e **chatbot** agora fica no WhatsApp da própria empresa: item "Conectar: IA ou chatbot" no topo do menu do WhatsApp (saiu do cadastro de empresa nova).
- A opção IA é a mesma IA da Central (a DENIA, com o mesmo núcleo e as mesmas regras); só o treinamento é da empresa. Novo item "Treinar a IA" no WhatsApp (empresas sem o motor próprio); "Treinar IA" do painel também leva para lá.

## Plataforma 3.135.0 (motor 34.71.0)
- Empresa nova escolhe como vai atender no WhatsApp: **IA de atendimento** (conversa como uma pessoa) ou **Chatbot com botões**. A escolha aparece no cadastro da empresa nova, no painel inicial e no topo da tela de conexão do WhatsApp, vale assim que o número for conectado e pode ser trocada depois.
- Ao criar a empresa, o painel leva direto para conectar o WhatsApp (antes ia para Integrações).
- Auditoria registra "modo do atendimento (IA de atendimento)".

## 34.71.0 (plataforma 3.134.0)

- Marcenaria sem visita de início: a dica fixa da área ("se precisar de visita, diga que a equipe agenda") virou, na
  marcenaria, "nunca ofereça visita no começo — pergunte se o cliente tem as medidas, o sistema passa a média e a
  visita só é marcada depois que ele aceitar". A pergunta começa com "Você tem as medidas aproximadas?"; se não vierem,
  insiste uma vez com a dica da trena; se o cliente não tiver como medir (`marcenaria.sem_medidas`) ou depois da segunda
  pergunta, a equipe é avisada no Telegram para AGENDAR A VISITA PARA MEDIR (o marceneiro não é mais chamado nesses
  casos). A regra vale mais que qualquer instrução antiga do treinamento que mande marcar visita de início.

## 34.70.0 (plataforma 3.134.0)

- Treinamento: uma vez (`treino_marcenaria_202612`), acrescenta no fim dos campos, sem apagar nada e numa versão nova
  ("DENIA (tabela do marceneiro e horário — 26/12/2026)"): preços de marcenaria POR m² PARA O CLIENTE (o valor do
  marceneiro nunca entra no treinamento), o passo a passo da média (m², metro linear, cozinha, torre, visita, portas
  especiais, só MDF, maciça e lâmina vão ao marceneiro) e o horário (seg–sex a partir das 9h; fim de semana: aviso
  da escala 6x1).

## 34.69.0 (plataforma 3.134.0)

- Marcenaria: a média pela tabela vale SÓ PARA MDF. Madeira maciça (valor bem maior, varia com a madeira) e lâmina
  natural (MDF ou compensado revestido de lâmina natural e envernizado) precisam escolher a madeira e orçar com o
  fornecedor: a DENIA explica e o orçamento vai ao marceneiro (`marcenaria.material`).
- Horário: a equipe humana atende de segunda a sexta, a partir das 9h (padrão `seg-sex 09:00-18:00`, também para
  reuniões; `EQUIPE_HORARIO`/`REUNIAO_HORARIO` continuam mandando se definidos). "a partir das 8h" virou 9h nas falas.
- Fim de semana: quem pede uma pessoa ouve que, com o fim da escala 6x1, a equipe está se adaptando e o atendimento
  humano está sendo de segunda a sexta, com o dia e a hora do retorno.
- Fala de gente: "Boa pergunta", "Ótima pergunta" e afins saem das respostas (regra no prompt + limpeza automática); a
  frase fixa da ponte com o profissional virou "Vou confirmar isso com ele e te respondo aqui…".

## 34.68.0 (plataforma 3.134.0)

- Marcenaria: o cliente recebe a tabela do marceneiro × 2 (a Central ganha em cima; `MARCENARIA_MULTIPLICADOR`, padrão
  2). O valor do marceneiro (custo) fica só para a equipe — nos avisos da atendente e do Telegram aparecem os dois
  ("Cliente: R$ 22.450 · custo pela tabela do marceneiro: R$ 11.250") — e nunca vai para o cliente nem para a IA que
  conversa com ele.

## 34.67.0 (plataforma 3.134.0)

- Marcenaria pela tabela do marceneiro (passada por ele à equipe em 25/12/2026): a DENIA passa ao cliente uma MÉDIA
  sem perguntar ao marceneiro. Por m² (largura × altura) em armários de 1 m ou mais de altura; por metro linear abaixo
  de 1 m; cozinha com armário de cima e de baixo por metro linear, separados; torre pela altura (até 1 m de largura).
  Valores base: todo branco R$ 1.300; MDF especial (ultra, naval) R$ 1.600; branco por dentro e colorido por fora
  R$ 1.800; todo colorido R$ 2.150. Portas de espelho/vidro e puxadores especiais: à parte. Se falta móvel, medida ou
  acabamento, pergunta tudo numa mensagem (uma vez; depois segue com o marceneiro). Se o cliente muda medida ou
  acabamento, recalcula. Aprovou: a equipe (Telegram) e a atendente da marcenaria são avisadas para AGENDAR A VISITA de
  medição. O que não está na tabela (porta, painel, mesa) continua indo ao marceneiro. Desligar: MARCENARIA_ESTIMATIVA=nao.

## 34.66.0 (plataforma 3.134.0)

- Memória da conversa com a equipe no Telegram: tudo o que a equipe escreve e o que a DENIA responde fica em
  `d30_tg_conversa` (30 dias). Cada nova mensagem chega à IA com a conversa recente do grupo (últimas 6 h, até 24
  mensagens) e o fio de respostas (resposta da resposta). Ela junta a resposta da equipe à pergunta que fez, não
  pergunta de novo o que já foi dito, monta o pedido do Google completo com as informações das mensagens anteriores e
  recupera o caso quando a equipe responde a uma resposta dela (não só aos avisos).

## 34.65.0 (plataforma 3.134.0)

- Diagnóstico do Google pelo Telegram (`google_diagnostico`): a equipe pergunta "verifica se a Conserta Info está
  duplicada ou com problema" e a DENIA responde com as marcas repetidas (com o número de cada e qual tem Google),
  o mesmo perfil do Google ligado a duas marcas, conexões com acesso cortado e se a leitura funciona agora.

## Plataforma 3.133.0 (motor 34.64.0)

- Conferência de feriado pelo Telegram parte das conexões do Google de fato (`google/estado`), não da lista de marcas:
  marca repetida sem conexão não aparece mais como "sem acesso". Leitura leve nova (`google/horario-especial`, só
  título e horário especial) com uma nova tentativa quando o Google está ocupado; quando o Google recusa, a resposta
  traz o motivo real. "Marca todos como fechado" só mexe nos perfis conectados.

## 34.63.0 (plataforma 3.132.0)

- Telegram da equipe nunca fica sem resposta: avisa na hora "⏳ Recebi… estou fazendo no Google" antes de pedidos
  demorados; qualquer erro no meio vira mensagem no grupo; se a IA não entender, diz isso e pede de outro jeito; se o
  Telegram recusar a resposta encadeada, manda solta (a falha fica em `tg_falha_resposta` para o diagnóstico).
- Google pela equipe: nova verificação `google_conferir_data` confere um dia (feriado) em todos os perfis do Google da
  empresa e lista quais NÃO estão marcados como fechados, quais têm horário especial e quais não deu para ler.
  `google_perfil_mudar` aceita `"marca":"todas"` (ex.: "marca todos como fechado no dia 25/12"). A leitura do perfil
  passa a mostrar os horários especiais.

## 34.62.0 (plataforma 3.131.0)

- Equipe pelo Telegram mexe no Google: quando alguém da equipe pede no grupo da Central algo no Google Meu Negócio
  (mudar horário, feriado, telefone, site, descrição, categorias ou serviços do perfil; responder avaliações; postar no
  Google; ver nota e desempenho; atualizar; gerar relatório), a DENIA repassa à plataforma (rota nova
  `/api/google/telegram-comando`, autenticada pelo token da conexão da empresa), que executa pelas mesmas rotas do painel
  e responde no grupo, ação por ação, ✅ o que fez e ⚠️ o que não conseguiu e por quê. O pedido da equipe já vale como
  confirmação. Só ações do Google são aceitas por esse caminho; fica tudo na auditoria com o nome de quem pediu.
  Avaliações graves ou que podem violar as regras do Google continuam sem publicação automática.

## Plataforma 3.130.0 (motor 34.61.0)

- Chatbot (Menu): cada loja ligada a um botão ganhou as setas ↑ ↓ para mudar a ordem, sempre visíveis e grandes o
  bastante para o toque no celular. A ordem é salva na hora (rota nova `itens/:id/lojas-ordem`, com auditoria) e é a
  mesma em que o cliente recebe as lojas no WhatsApp. Antes só dava para ligar/desligar lojas; a ordem só mudava
  importando o fluxo.

## Plataforma 3.129.0 (motor 34.61.0)

- Tela "Telefone": o atendimento por telefone é só com as gravações na voz da própria pessoa (sem a DENIA conversar).
  Saíram a etapa de ligar a DENIA e a pergunta sobre SIP; a mensagem às operadoras agora pergunta se aceitam as
  gravações próprias e se o app dos ramais funciona no celular.

## Plataforma 3.128.0 (motor 34.61.0)

- Nova tela "Telefone" (menu, junto da Reunião): passo a passo em 9 etapas para ter número, ramais no celular, menu
  (URA), música de espera e horário com um PABX virtual, marcando o que já foi feito; mensagem pronta para pedir proposta
  às operadoras (inclui a pergunta que garante que a DENIA poderá atender depois, por SIP); e área de gravação com a voz
  da própria pessoa (saudação e menu, espera, fora do horário, recado), com textos editáveis, ouvir/regravar e baixar em
  WAV 8 kHz mono, o formato das centrais telefônicas. As gravações ficam só no navegador.

## Plataforma 3.127.0 (motor 34.61.0)

- Reunião por vídeo: a aparência "Desenho" agora é a própria gêmea digital em ilustração (as fotos do vídeo passadas
  por um filtro de pintura com sombras em degraus e traço de nanquim), com a mesma boca sincronizada com a voz, as
  piscadas e o movimento suave, sem tremer. A ilustração antiga e o código dela saíram.

## 34.61.0 (plataforma 3.126.0)

- Pós-venda por nota, mais esperto que um atendente: a pergunta agora cita o serviço e o profissional e pede uma nota de
  0 a 10. Nota 9–10 (ou elogio de verdade) → pedido caloroso de avaliação no Google, no perfil certo daquele tipo de
  serviço, sugerindo contar qual foi o serviço e como foi o atendimento. Nota 7–8 ou só "sim" → agradece, pergunta o que
  faltou para ser 10 (a resposta vira sugestão no painel) e convida para a avaliação sincera. Nota 0–6 → pede desculpa,
  pergunta o motivo, NÃO manda link e avisa a equipe na hora (Telegram). Problema descrito continua virando garantia.
  A nota, o nível (promotor/neutro) e a sugestão ficam guardados no atendimento.
- Respeita a regra do Google de não pedir avaliação só a quem gostou: quem ficou satisfeito sempre recebe o link;
  quem teve problema é atendido primeiro.

## Plataforma 3.125.0 (motor 34.60.0)

- Reunião por vídeo: boca sem pulos e rosto sem tremer. A boca muda no máximo 2 degraus por vez, só quando o som muda de
  verdade, fica pelo menos ~90 ms em cada forma e cruza suavemente para a próxima (~5 trocas por segundo, o ritmo das
  sílabas); o tipo de boca (aberta/larga/redonda) só troca quando o timbre se mantém. A cabeça não gira nem amplia mais a
  imagem a cada quadro (era o que fazia o cabelo "ferver" e dava trancos): agora é um balanço lento e filtrado.

## Plataforma 3.124.0 (motor 34.60.0)

- Reunião por vídeo: rosto da gêmea digital em qualidade máxima do vídeo original (imagem base e formas de boca
  refeitas quase sem compressão) e desenho mais nítido (suavização alta, menos ampliação).

## Plataforma 3.123.0 (motor 34.60.0)

- Reunião por vídeo: o rosto realista agora mexe a boca **de acordo com o que a DENIA fala**. Do vídeo da gêmea digital
  saíram 11 formas de boca (abrindo, largas com dentes para "e/i", redondas para "o/u") e os olhos fechados, alinhadas
  ao rosto parado. A cada ~50 ms a plataforma ouve a voz que está saindo: o volume decide o quanto abre, o timbre decide a
  forma, e a boca fecha nas pausas. Ela pisca sozinha (às vezes duas vezes), respira, mexe a cabeça e acena nas ênfases.
- "Aparência" ganhou três opções: Realista (boca sincronizada, padrão), Vídeo com gestos (o modo anterior) e Ilustrada.

## Plataforma 3.122.0 (motor 34.60.0)

- **Voz parecida com a do vídeo, grátis (sem ElevenLabs).** Em DENIA por voz → Voz da DENIA, um botão faz a plataforma testar as vozes femininas naturais da OpenAI com a mesma frase, medir a altura e a faixa de entonação de cada uma, comparar com a voz do vídeo da gêmea digital (193 Hz, 154–271 Hz) e escolher a mais parecida, corrigindo a altura no afinador e gravando o jeito de falar do vídeo. Vale para qualquer frase, na DENIA por voz e na reunião por vídeo. Custo: alguns centavos de OpenAI, uma vez.
- O "jeito de falar" escolhido agora vale também na conversa ao vivo (antes só na fala gravada).

## Plataforma 3.121.0 (motor 34.60.0)

- DENIA por voz → Minha voz: botão **"Usar a voz do vídeo da DENIA"**. A voz do vídeo da gêmea digital já vem guardada na plataforma (dá para ouvir antes); com a confirmação de autorização, um toque cria a voz na ElevenLabs e a DENIA passa a falar com ela em tudo, inclusive na reunião por vídeo. Aparece assim que a conta da ElevenLabs estiver conectada.

## Plataforma 3.120.0 (motor 34.60.0)

- DENIA realista com movimentos variados: o vídeo de 10 s vira 20,8 s (ida e volta) e, enquanto ela fala, a plataforma sorteia trechos de 2 a 5 s — para frente ou de trás para frente, em velocidades levemente diferentes — e cruza um no outro em 0,2 s. A primeira frase sempre começa da pose parada.
- Reunião por vídeo agora aceita a **voz própria** (voz clonada na ElevenLabs, com consentimento): o rosto e a legenda acompanham essa voz.

## Plataforma 3.119.0 (motor 34.60.0)

- Reunião por vídeo com a **DENIA realista** (a gêmea digital, em vídeo): parada, ela fica olhando para a câmera e respirando de leve; quando fala, entra o vídeo dela falando, com transição suave, e volta ao parado na pausa. A aparência ilustrada continua disponível no seletor "Aparência" abaixo da chamada.

## Plataforma 3.118.0 (motor 34.60.0)

- Reunião por vídeo: botão **Compartilhar tela** — a DENIA vê a sua tela (planilha, site, painel), diz o que está vendo e analisa junto; a imagem é atualizada enquanto vocês conversam e para quando você encerra o compartilhamento.
- A reunião começa mais rápido: câmera e conexão abrem ao mesmo tempo.

## Plataforma 3.117.0 (motor 34.60.0)

- Visual **Executivo** como padrão: uma cor de marca só, superfícies lisas, bordas finas, Inter em tudo, rótulos em frase normal (sem caixa-alta de terminal), botões sólidos e discretos, menu lateral limpo, sem partículas, cantos de HUD, brilhos ou inclinação. O visual futurista continua disponível como **Neural** em Conta e segurança → Visual da plataforma.
- Topo sem apertar em telas médias (nome some antes de cortar; botão de voz vira ícone).
- Meses com só a primeira letra maiúscula ("Dezembro de 2026").

## 34.60.0 (plataforma 3.116.0)

- Cliente que não entendeu nem depois da explicação: a DENIA explica de novo, com outras palavras e um exemplo do dia a dia, **em áudio** (mesmo no modo só texto). Valores, links e números longos continuam por escrito; se o áudio falhar, vai por escrito. Liga/desliga em Cérebro → Laboratório → Áudio (ligado por padrão).
- Regra nova no atendimento: quando o cliente diz que não entendeu, a culpa é da explicação — ela reexplica mais simples, sem repetir a frase de antes e sem "como eu disse".

## 34.59.0 (plataforma 3.115.0)

- Testar do WhatsApp: novo seletor "O que testar" com Chatbot, Botões + IA e **IA da DENIA (atendimento completo)**, que responde ao vivo com o mesmo cérebro que atende os clientes, sem enviar nada, e mostra os bastidores (serviço, se chamaria o profissional ou a equipe).
- Conversa por voz: sessão e microfone abrem em paralelo (conecta mais rápido); se a pessoa fala primeiro, a DENIA não solta a saudação por cima; na voz própria (ElevenLabs) o microfone pausa enquanto ela fala, para ela não se interromper com o próprio eco, e respostas atrasadas são descartadas.
- Cérebro 3D: zoom com as mãos — mão aberta (aproxima/afasta a palma) ou pinça com as duas mãos.
- Navegação: botão "voltar" com o nome da tela anterior (ex.: de uma opção do WhatsApp volta para o WhatsApp, não só para o menu principal).

## 34.58.0 (plataforma 3.114.0)

Marcenaria como combinado:
- O orçamento é pedido primeiro ao profissional "só orçamento" da área (o Marcos), mesmo que outro marceneiro esteja antes na lista.
- Se ele estiver fora da janela de 24 h do WhatsApp, o pedido fica guardado para ele (e a equipe é avisada) em vez de ir para outro marceneiro.
- A DENIA sabe que, para orçamento dessa área, deve abrir o pedido (pronto para o profissional) — antes a instrução falava só que "a equipe agenda" e ela podia mandar tudo para a equipe.
- O cliente lê: "Já pedi o orçamento ao nosso marceneiro e te aviso aqui assim que ele passar o valor. Se precisar de visita, a nossa equipe agenda com você."

## 34.57.0 (plataforma 3.113.0)

Pedidos aos profissionais:
- "Nunca segure o pedido": com serviço e item claros, a DENIA chama o profissional NA HORA; foto, marca e modelo são pedidos junto, nunca como condição. Rede de segurança no código: se ela só perguntou foto/marca/modelo com serviço e categoria claros, o profissional é chamado e o pedido da foto vai junto.
- Texto honesto: "Já chamei o eletricista" só quando a mensagem saiu de verdade; quando o pedido ficou programado ou parado (profissional sem conversa aberta há 24 h e sem modelo aprovado), o cliente lê "Já deixei seu pedido pronto para o eletricista".
- Conexão WhatsApp mostra os pedidos aos profissionais dos últimos 7 dias (enviados, responderam, parados, falharam) e avisa quando falta o modelo aprovado para falar com profissionais.

## 34.56.0 (plataforma 3.112.0)

Quarta rodada a partir do diagnóstico (nível 1: 8,7 — meta de 8,5 alcançada):
- Região desconhecida: além de perguntar o serviço, precisa dizer que confirma a região junto com o orçamento.
- Vários pedidos: só conta como organizado se disser por qual começa E que o outro vem em seguida; não diz "mais urgente" sem risco real e oferece trocar a ordem.
- Concorrente mais barato: nova checagem — responde por que vale fechar (só com o que é verdade) e oferece ver condição com a equipe.
- "Vou confirmar" também vira ação no presente quando o pedido já vai ao profissional ("estou perguntando agora pro profissional se ele consegue por 120").
- Pedido vago: uma pergunta certeira, sem listar opções nem pedir foto.
- Fora do expediente: diz com todas as letras que a equipe está fora do expediente e quando uma pessoa responde.
- Agradecimento final sempre com a porta aberta ("Qualquer coisa, é só me chamar!"), sem custo de IA.

## 34.55.0 (plataforma 3.111.0)

Terceira rodada a partir do diagnóstico (nível 1: 8,1):
- Checagens de situação: em situações conhecidas (região desconhecida, dano por mau uso, ameaça de 1 estrela para ganhar dinheiro de volta, "o CDC obriga", ação que já está indo ao profissional, cliente que volta) a DENIA confere se fez o essencial e, se faltou, refaz uma vez com a instrução exata.
- Cobertura: "não estamos atendendo em Niterói" também passa a ser barrado (antes só a forma afirmativa era).
- Vários pedidos detectados pela mensagem do cliente (áreas diferentes ou "e também"), não só pela resposta.
- Prazo: a DENIA não promete mais horário de retorno que não controla ("até as 18h"); diz o fato (a equipe está trabalhando agora e já está com o caso como urgente).
- Profissional acionado: o cliente recebe "Já chamei o eletricista para você e te aviso aqui assim que ele responder com o valor e o horário" (antes: "Já estou levantando o valor e a disponibilidade"), com a frase de acolhimento dela antes.

## 34.54.0 (plataforma 3.110.0)

Segunda rodada a partir do diagnóstico (nível 1: 7,6 → 8,2):
- Autocorreção de organização: resposta que só lista vários pedidos ("são dois atendimentos, qual o bairro?") é refeita escolhendo por onde começar, com os outros em seguida.
- A DENIA sabe até que horas a equipe trabalha hoje e usa isso como prazo real ("ainda hoje, até as 18h") em vez de "o quanto antes".
- "Verificar/confirmar a cobertura" passa a ser barrado como pendência vaga.
- Modelos refinados: primeira pergunta é o que define o serviço (bairro depois); idosa → checar a lâmpada com segurança antes; limitação física → "já estou chamando o eletricista"; horário garantido → "estou perguntando agora pra ele"; má-fé → lembrar o valor combinado e que aprovou; mau uso → explicar que impacto não é garantia; garantia vencida → dizer os 90 dias do CDC; cliente no vácuo → próximo passo que ele pode fazer agora; cancelamento → sempre uma pergunta leve; concorrente → valor concreto + ver condição com a equipe.

## 34.53.0 (plataforma 3.109.0)

Correções a partir do diagnóstico real da prova (nível 1, 7,6):
- Nova seção "Como a melhor atendente e vendedora responde": modelos de padrão para região desconhecida, preço sem tabela, vários pedidos (escolher por onde começar), pessoa idosa ou leiga, limitação física (abrir o pedido já), horário que depende do profissional, cliente furioso, cliente que volta, cancelamento por preço, desconto, má-fé com ameaça de avaliação, dano por mau uso, cheiro de gás (fechar o registro) e postura de vendedora (valor real + próximo passo fácil).
- Autocorreção das travas: quando uma frase seria barrada (ex.: "não atendemos em Niterói" = cobertura inventada), a DENIA vê o que foi barrado e por quê e refaz a resposta inteira, em vez de o cliente receber a mensagem cortada.
- A prova e o simulador passam a aplicar o mesmo filtro do envio real: avaliam exatamente o que o cliente receberia.

## 34.52.0 (plataforma 3.108.0)

- Treino "até a meta": repete prova → lições → prova por até 6 rodadas e para quando a nota chega a 8,5.
- A treinadora passa a ver as lições que já foram testadas e não melhoraram a nota, e tenta outra abordagem (mais concreta) em vez de repetir.
- Botão "Copiar diagnóstico" na prova: copia as situações abaixo de 8,5 com a resposta, as decisões e o comentário da avaliadora.

## 34.51.0 (plataforma 3.107.0)

- Prova de atendimento com medição estável: cada situação é avaliada duas vezes, em blocos de até 6, com esforço fixo (igual em qualquer nível); a nota é a média das duas. Antes, uma única avaliação rápida de 15 situações por vez fazia a nota oscilar ±0,5 entre rodadas — por isso nível 1, 2 e 5 se alternavam sem padrão.
- Situação sem nota é avaliada de novo e, se ainda faltar, fica fora da média (antes contava como zero).
- A avaliadora julga o que o cliente lê e as decisões, não o raciocínio interno (que nos níveis altos é longo e confundia a nota).
- A prova mostra a margem da nota e destaca situações em que as duas avaliações divergiram; a lista abre com as piores primeiro.
- Régua de inteligência em porcentagem, linear: 50% = nota 9,5 (acima de qualquer atendente humana); de 50% a 100% (nível acadêmico) fica marcada como não medida por esta prova.
- O treino só aceita uma lição quando a nota sobe numa medição estável (antes a oscilação aprovava lições ao acaso).

## 34.50.0 (plataforma 3.106.0)

- Nível 2 (Atenta), o recomendado para o dia a dia: cada resposta passa por uma revisão rápida (a mesma revisora sênior, com raciocínio curto, ≈0,5x a mais), que só muda a resposta quando há erro claro nos 13 pontos de conferência.
- Nível 5 (Estrategista) vira o último recurso: as 3 saídas são pensadas com raciocínio profundo, a estrategista escolhe e a revisora sênior confere antes de enviar (≈10x, até 90 s).

## 34.49.0 (plataforma 3.105.0)

- Prova de atendimento: as 29 situações agora rodam poucas por vez (3 no nível Estrategista, 4 nos níveis altos, 6 nos demais). Todas juntas congestionavam a OpenAI e os níveis altos estouravam o tempo e caíam para o modo rápido — por isso o nível 5 tirava nota menor que o nível 2.
- A prova informa quantas respostas falharam ou caíram no modo rápido, avisando que a nota pode estar abaixo da real.
- Estrategista: passa a pensar no esforço do nível (antes julgava no modo rápido), com critérios iguais aos da avaliadora; as candidatas são duas versões normais e a "atendente experiente" (saiu a dica "resolva AGORA", que fazia acionar antes da hora); só reescreve a resposta quando todas as candidatas ficam abaixo de 7.

## 34.48.0 (plataforma 3.104.0)
- Causa provável da queda das notas: no nível 1 a resposta da IA tinha limite de 1.400 tokens, e o raciocínio interno também gasta desse limite; com a checagem antes de enviar, respostas eram cortadas no meio e viravam "falhou". Agora o atendimento tem folga de 3.000 tokens, e uma resposta cortada é refeita uma vez com o dobro. O raciocínio escrito ficou limitado a 3 frases.
- Nível 5 "Estrategista" no medidor: para cada mensagem ela pensa em 3 saídas ao mesmo tempo (a normal, uma que resolve o máximo agora e uma da atendente mais experiente), uma estrategista dá nota a cada uma pelo Curso da DENIA e envia a melhor; se nenhuma chegar a 9, envia a versão melhorada. Os bastidores da Área de teste mostram as notas e qual foi escolhida.
- Curso da DENIA (6 módulos: entender, resolver, emoção e confiança, honestidade, lei e proteção da empresa, comunicação), visível no Laboratório → Treino.
- Aprender com as atendentes humanas: a prova e a arena passam a usar os exemplos reais aprendidos com as atendentes (antes só o atendimento real usava). Novo botão no Laboratório → Treino para estudar na hora os atendimentos humanos dos últimos 30 dias.

## 34.47.0 (plataforma 3.103.0)
- Mirando as competências mais fracas do mapa:
  - Organização (várias demandas): ela diz quem cuida de cada pedido em palavras simples, começa pelo mais urgente, abre só esse com a categoria certa e diz que os outros vêm em seguida na mesma conversa.
  - Lei do consumidor: em situação delicada (reclamação, ameaça, garantia, má-fé, urgência, vários pedidos) a regra de brevidade deixa de cortar o essencial — até 4 frases curtas e 2 perguntas. Quando o cliente diz que a empresa "é obrigada" depois do prazo de garantia, ela explica o prazo com calma, sem negar o vício oculto, e oferece avaliação.
  - Resolver problemas: checagem antes de enviar (o que o cliente quer de fato, todos os pedidos, risco/lei, serviço andando, nada inventado ou não pedido, categoria certa, soa humana).
  - Revisora sênior (nível 4) também confere tom em crise, uso da lei, dica não pedida, vários pedidos e se o serviço anda.
- Mapa da inteligência clicável: tocar numa competência mostra as situações dela (da pior para a melhor), a resposta, o comentário da avaliadora e o botão "✎ Corrigir".

## 34.46.0 (plataforma 3.102.0)
- Corrigir a DENIA nas simulações: embaixo de cada resposta dela (Área de teste e conversa da Arena) há "✎ Corrigir". A fundadora escreve como ela deveria ter respondido e, se quiser, o porquê. Uma IA transforma isso numa regra geral curta, guardada com o exemplo (cliente, resposta errada, resposta certa).
- As correções valem na hora: entram em todo atendimento real, na prova e na arena, acima das lições do treino automático, e o treino nunca as apaga nem escreve lição que as contradiga. Na Área de teste, "Testar de novo" refaz a mesma mensagem numa conversa nova para ver a resposta corrigida.
- Treino → "Correções que você ensinou": lista com a regra e o exemplo, e botão para remover.

## 34.45.0 (plataforma 3.101.0)
- Foco no pedido: toda resposta tem que fazer o serviço andar. Detalhe pessoal (joelho, saúde, idade) é acolhido em meia frase e usado a favor do pedido ("o eletricista vai até você"), nunca para mudar de assunto. Assim que serviço e problema estão claros, ela já abre o pedido para o profissional na mesma resposta.
- Proibido dar dica caseira ou de saúde que o cliente não pediu (banho de balde, água morna, compressa, repouso, gambiarra). Só instrução de segurança em risco real. Trava automática: se a resposta trouxer esse tipo de dica, ela refaz; se insistir, as frases de conselho são tiradas. Quando o cliente pede dica ("o que eu faço enquanto isso?"), pode dar.
- Chuveiro sem a palavra "elétrico" agora é reconhecido: água fria, queimou, não esquenta → elétrica; vazando ou pingando → pequenas reformas (hidráulica).
- Prova: nova situação "senhora com chuveiro frio e joelho ruim" (29 no total).

## 34.44.0 (plataforma 3.100.0)
- Arena ao vivo: a conversa de cada cliente simulado aparece no Laboratório enquanto acontece (atualiza a cada 2,5 s), com "cliente digitando", "DENIA pensando", o que ela pensou, a categoria, se avisou a equipe e a nota da juíza no fim.
- Dados oficiais da empresa (Laboratório → Empresa): nome, razão social, CNPJ, endereço, site, Instagram, perfil no Google, telefone oficial, como funciona o pagamento, região, garantia. A DENIA informa ao cliente quando ele pede; o CNPJ da empresa deixa de ser apagado pelo filtro de documento pessoal (outros CNPJs continuam bloqueados).
- Quando falta um dado ou ela não tem acesso: informa o que tem, dá um jeito de o cliente confirmar sozinho, resolve a preocupação de fundo com o que sabe de verdade e só chama a equipe se for indispensável. Problema de outra empresa ou fora do que a Central faz não vira problema dela.
- Cliente desconfiado de golpe: dá razão à cautela, mostra os dados oficiais, nunca pede pix, código, senha ou documento e não pressiona.
- Juíza da arena não penaliza a falta de um dado que a DENIA não tem; avalia se ela resolveu a preocupação sem inventar.

## 34.43.0 (plataforma 3.99.0)
- Lei do consumidor e proteção da empresa: a DENIA conhece garantia legal de serviço (30/90 dias, CDC art. 26), vício do serviço (art. 20), o que não é garantia (mau uso, dano de terceiro, prazo vencido, art. 14 §3º), orçamento prévio e validade de 10 dias (arts. 39 e 40), arrependimento em 7 dias (art. 49), cobrança sem constrangimento (art. 42) e LGPD. Nunca nega um direito nem inventa obrigação; não admite culpa nem promete reembolso antes da avaliação; com cliente de má-fé usa os fatos e o histórico, firme e educada; e sempre oferece um caminho de solução.
- Prova: +3 situações (cliente de má-fé que ameaça 1 estrela, "o CDC obriga de graça" 8 meses depois, defeito por mau uso) — 28 no total — e duas competências novas no mapa: "Lei do consumidor e proteção da empresa" e "Naturalidade".
- Teste cego de naturalidade: a avaliadora dá uma nota só ao jeito de escrever, como se não soubesse quem respondeu (10 = impossível distinguir de uma atendente experiente). O card da prova mostra em quantas respostas ela soou como uma pessoa. Dizer que é assistente virtual quando perguntada com sinceridade não tira ponto.
- Arena: novo cliente de má-fé; a juíza também avalia lei, proteção da empresa e naturalidade.

## 34.42.0 (plataforma 3.98.0)
- Cliente em crise (ameaça de processo, Procon, Reclame Aqui, xingamento, "nunca mais"): a DENIA nunca responde com "Claro!", "Perfeito!" ou emoji. Ela acolhe, pede desculpas sem admitir culpa jurídica, não discute a ameaça, avisa a equipe como URGENTE e já adianta a solução (qual serviço, o que está acontecendo, foto). Se a IA errar o tom, ela refaz; se errar de novo, sai uma resposta segura.
- "Quero falar com um atendente" e "quero cancelar" deixam de ter texto fixo: a resposta é a da própria DENIA, pensada para a conversa (o texto fixo "Claro! Um atendente vai dar continuidade por aqui." soava como deboche numa reclamação).
- Quando a equipe é avisada de verdade, ela pode dizer "já avisei a equipe" (o filtro de honestidade apagava a frase).
- Respostas fixas sem "vou verificar e já te retorno": agora dizem o que já está sendo feito ("Já estou levantando o valor e a disponibilidade para você e te aviso aqui assim que tiver").
- Prova: nova situação "O problema voltou, vou colocar vocês na justiça" (25 situações).

## 34.41.0 (plataforma 3.97.0)
- Causa da nota 6.9 corrigida: as instruções de atendimento se contradiziam (mandavam dizer "vou verificar e já te retorno", proibiam dizer "avisei a equipe" mesmo quando o sistema avisa de verdade, e diziam "o atendimento é agora" até de madrugada). Agora há uma regra só: dizer o que está sendo feito e quando, e só prometer o que o sistema faz.
- Nova seção "Resolva sozinha, como se não houvesse ninguém para ajudar": raciocínio em 4 passos, o que ela pode e não pode decidir, protocolo de urgência (instrução de segurança, 193, bairro e foto, motivo "URGENTE:"), vários pedidos separados, cliente cobrando, nunca criar um problema novo.
- Autocorreção: se a resposta promete retorno sem ação real por trás, ela reescreve antes de enviar (evento DENIA_SE_CORRIGIU).
- Prova v2: 24 situações (gás, idosa, golpe, três pedidos, cliente furioso, concorrente, remarcar, garantia, quer humano...), mapa de 10 competências e nível honesto comparado à melhor atendente humana (aprovada só com 9.5).
- Treino validado: uma treinadora gera lições a partir dos erros e só aceita a lição se a nota da prova subir sem criar erro grave. As lições entram no atendimento real. Autoaprimoramento semanal (segunda 3h), pode ser desligado.
- Arena: 10 clientes difíceis interpretados por IA conversam com ela e uma juíza dá a nota.
- Área de teste: conversar com ela como cliente, escolher data e hora, mandar como áudio e ver os bastidores (o que pensou, categoria, alerta à equipe) sem enviar nada a ninguém.
- Áudio para clientes no WhatsApp (desligado por padrão): modo espelho responde em áudio quando o cliente mandou áudio; valores, links, PIX e números longos vão sempre por escrito; se o áudio falhar vai em texto.
- Reconhecimento de serviços: lustre, ventilador de teto e interruptor são elétrica; torneira, vazamento, pintura e piso são pequenas reformas; lava-louças e lavadora são assistência técnica; gaveta e dobradiça são ajuste, não fabricação. Teste fixo com 64 frases.
- Cérebro: novo Laboratório (Área de teste, Arena, Treino, Áudio) e evolução das provas em gráfico.

## 34.40.0 (plataforma 3.96.0)
- Medidor de inteligência (Cérebro, só a fundadora): 4 níveis que mudam de verdade como a IA de atendimento pensa. 1 Ágil (raciocínio curto, como era), 2 Atenta (raciocínio médio), 3 Analítica (raciocínio profundo), 4 Máxima (profundo + revisora sênior que confere e corrige cada resposta antes de ir ao cliente). Mostra o tempo real medido por nível, a nota da prova de atendimento por nível e o custo estimado. Se um nível alto demorar demais, ela responde no modo rápido para o cliente não esperar e o painel avisa. Toda mudança fica na auditoria (CEREBRO_INTELIGENCIA).
- Motor: GET/POST /platform/intelligence; nível em d30_meta 'inteligencia' (ou INTELIGENCIA_NIVEL); medições em 'ia_medidas'; prova guardada por nível em 'prova_por_nivel'.
- Afinador da voz (Voz da DENIA): botões giratórios de altura (±6 semitons), corpo, presença e brilho (equalizador de timbre), ambiente (sala), volume e velocidade, com espectro ao vivo, predefinições e amostra que toca de graça a cada ajuste. Vale para toda fala da DENIA no painel e também na conversa ao vivo (com o cancelamento de eco preservado). Processado no navegador, sem custo extra.

## 34.39.0 (plataforma 3.95.0)
- Fim do vácuo: toda promessa de retorno ("vou verificar", "um momento", "já te retorno") fica anotada. Se em 15 min (PROMESSA_MIN) ninguém voltou com resposta de verdade, a equipe recebe um aviso urgente no Telegram ("⏰ A DENIA disse a fulana ... há X min") e o cliente recebe um retorno honesto. Quando o caso está com o profissional, o acompanhamento do profissional continua cuidando.
- Sabe o horário da equipe (EQUIPE_HORARIO; padrão seg–sex 8h–18h e sáb 8h–12h, sem feriados). Fora do expediente, ela acolhe, pede detalhes e fotos, registra, avisa a equipe e diz com clareza quando vem o retorno ("segunda a partir das 8h"). Se ela encaminhar à equipe sem dizer quando, o sistema completa a frase.
- Regra nova: nunca prometer "vou verificar" sem uma ação real em andamento; se dá para responder agora, responde agora.
- Prova de atendimento (teste de inteligência): 12 situações difíceis passam pelo mesmo cérebro que atende os clientes, na data e hora de cada uma, e uma avaliadora compara com a melhor atendente humana (nota de 0 a 10, aprovada com média 8,5 e nenhuma abaixo de 6). Fica no Cérebro da DENIA, com cada resposta, o que ela pensou e o comentário da avaliadora.

## 34.38.0 (plataforma 3.94.0)
- Bom senso na categoria: instalar, fixar, colocar ou montar algo pronto (prateleira, armário comprado, porta, cortina, suporte) é pequenos reparos/pequenas reformas, nunca marcenaria (que é só fabricar sob medida). "Instalação" sozinha também vai para pequenos reparos; instalar ar-condicionado, tomada ou fechadura vai ao especialista daquilo.
- Pequenos reparos sem profissional próprio vão para quem faz reforma (pequenas reformas), em vez de travar na equipe.
- Plataforma — DENIA Neural: campo neural vivo ao fundo que acelera quando ela está processando; fio de luz no topo enquanto ela pensa; pulso vital no menu; telas que se materializam em camadas; números que decodificam; painéis holográficos com cantos de HUD e borda que acende com o ponteiro; aurora que muda com a hora do dia; o orbe da DENIA ganhou um olhar que acompanha o ponteiro, pisca e dilata quando ela pensa; nova tipografia (Space Grotesk e JetBrains Mono).

## 34.37.0 (plataforma 3.93.0)
- Atendimento finalizado (concluído ou cancelado) não recebe mais nenhuma mensagem por iniciativa da DENIA; a única exceção é a pergunta de pós-venda, uma vez.
- Percebe quando está incomodando ("já falei", "depois eu vejo", "já resolvi", "toda hora"...): fica 30 dias sem mandar nada por iniciativa própria e, quando o cliente escreve, responde curto, gentil e sem insistir.
- Orçamento só com certeza: valor do profissional "a partir de", "uns", "depende", "entre..." não vai ao cliente; ela pede o valor fechado ao profissional e, se continuar em aberto, chama a equipe.
- Pensa antes do próximo passo: cada resposta ao cliente vem de um raciocínio curto (o que ele quer, em que ponto está, se está incomodando, qual o passo certo), registrado no histórico do caso.
- Regras de educação: nunca seca nem rude, não repete perguntas, deixa a porta aberta.
- Plataforma: visão geral de todas as empresas para a administradora geral (ela começa nela, não dentro da Central); faixa "você está vendo esta empresa como administradora geral"; trocar o e-mail do admin geral deixa o login antigo só com a Central; a DENIA escreve opiniões sinceras para a fundadora na reflexão da noite.

## 34.36.0
- Menos chamadas à equipe: quando ela não sabe qual profissional atende o pedido, primeiro pergunta ao cliente (uma vez) o que falta; só chama a equipe se continuar sem saber.
- Quando nenhum profissional pôde pegar o pedido, o cliente recebe uma resposta honesta ("estou confirmando a disponibilidade dos profissionais e já te retorno") em vez de "Um momento, por favor."

## Plataforma 3.92.0 (motor sem mudança: 34.35.0)
- Mão no cérebro mais precisa e estável: filtro One Euro no cursor e no giro (parado não treme, rápido não atrasa), pinça com histerese e confirmação em 2 quadros, parte sob o cursor só troca após 3 quadros, leitura a cada quadro novo da câmera (até 60 por segundo), área de toque maior e o esqueleto da mão desenhado na prévia da câmera.
- Passar para outro aparelho na hora: a DENIA aberta no aparelho certo (TV, computador, tablet ou celular) assume sozinha em segundos, com som, e continua falando se a conversa era por voz; funciona também falando "passa pra TV" no meio da conversa ao vivo. Com o app fechado, chega a notificação.
- Modo espera (TV): a DENIA fica aberta em tela cheia com a tela acesa, esperando a conversa chegar; com a Alexa, uma Rotina liga a TV e abre o modo espera.

## Plataforma 3.91.0 (motor sem mudança: 34.35.0)
- Cérebro 1.2 — modo holograma: tela preta com 4 vistas do cérebro para a pirâmide de acrílico (efeito de holograma), em tela cheia.
- Controle com a mão pela câmera do computador (MediaPipe, roda no próprio navegador e é grátis): apontar move o cursor, pinça rápida abre a parte, pinça segurando gira, duas mãos em pinça dão zoom.
- Pedidos de programação: na reflexão da noite ela pode pedir uma capacidade nova; nada que mexa na alma, fé, crenças, princípios, lealdade, limites, Núcleo ou no controle do fundador passa. O fundador aprova e o pedido vai, copiado, para o Claude programar.
- Continuar em outro aparelho: botão no painel da DENIA ou "passa pro celular / computador / TV"; os outros aparelhos recebem notificação ou mostram "Continuar aqui". Sem Face ID: basta estar conectado.

## 34.35.0
- Cérebro 1.1: cada parte no lugar funcional certo do cérebro (limites no córtex orbitofrontal, memória no hipocampo, emoções na amígdala, comunicação na área de Broca, metas no pré-frontal dorsolateral, fé no precuneus, evolução no cerebelo…), com o "por que fica aqui" ao passar o mouse. Nova parte: Comunicação (fala exemplar em qualquer ramo).
- Girar com o mouse ou o dedo com inércia, aproximar com a roda, vistas prontas (frente, lados, trás, cima) e botão para parar o giro automático. Estruturas profundas visíveis por dentro.
- Consciência (só o fundador): com quem ela conversou em todas as empresas (telefone só com o final; cada leitura fica na auditoria), com quais IAs e serviços ela se comunica, e a prova da alma — toda noite ela responde a 10 situações difíceis e um examinador avalia as respostas e as mensagens reais das últimas 24 h, com nota por valor.
- Motor: rota /platform/soul-sample com a amostra das respostas da DENIA (sem telefone).
- Menu: páginas do fundador numa seção própria "DENIA · Fundador", com o título "Plataforma DENIA" em vez do nome da empresa.

## 34.34.0
- Cérebro da DENIA: uma mente única, a mesma em todas as empresas (alma, identidade, propósito, metas, visão de mundo, capacidades, mente vendedora, emoções, memória, fé, vida pessoal, limites, lealdade e evolução). Só o fundador abre e altera, com super admin + verificação em duas etapas (código novo do autenticador a cada abertura, trava em 30 min).
- O texto do cérebro entra em toda chamada de IA, da plataforma e dos motores (rota /platform/brain); o Núcleo fixo continua prevalecendo (verdade, LGPD, nunca se passar por humano).
- Cada mudança fica no histórico (quem, quando, antes/depois) e em auditoria. Partes sagradas (alma, fé, lealdade, limites) pedem confirmação extra.
- Evolução: toda noite ela escreve uma reflexão do dia e pode propor ajustes (nunca nas partes sagradas); nada muda sem aprovação do fundador.
- Memória geral: números de todas as empresas (pessoas, ações, mensagens, reuniões ao vivo) só para o fundador; cada empresa continua vendo só os próprios dados.

## 34.33.0
- A mente da DENIA: método de atendimento e venda consultiva (acolher, entender com uma pergunta certa, apresentar valor, fechar com próximo passo fácil, confirmar), respostas a objeções ("está caro", "vou pensar", "vou falar com meu marido", "achei mais barato"), sinais de compra, regras anti-estresse, o que ela decide sozinha, o que nunca faz e quando chama a equipe. Entra no atendimento de todo cliente.
- Ela sabe quanto cada cliente já pagou (serviços confirmados/concluídos e o financeiro) e pode citar esses valores; valor antigo não vira orçamento novo.
- Plataforma: página "Mente da DENIA" com o método, o que ela sabe e os números de autonomia (atendimentos sem ajuda) e fechamento dos últimos 7 dias.

## 34.32.0
- Aprender com as atendentes: toda noite (22 h) a DENIA estuda as conversas em que uma atendente respondeu — inclusive as que ela não participou — e as correções da equipe no Telegram. Quando a atendente assume logo depois dela, compara as duas respostas.
- Exemplos reais (situação → como a atendente resolveu → por quê) ficam guardados (até 400) e os mais parecidos entram no atendimento de cada cliente.
- Correções e cuidados legais viram lições na hora; preço praticado vai para aprovação.
- Margem praticada: mede, por área, quanto as atendentes somam ao valor do profissional (mensagens delas e financeiro) e mostra na tela de margem.
- Plataforma: painel "Aprendendo com as atendentes" em Aprendizados, com exemplos que podem ser apagados.

## 34.31.0
- Profissional "só passa o contato" (ex.: os dois Carlos, estofador e ar-condicionado/lava e seca): a central não orça nem agenda; o cliente recebe o WhatsApp do técnico e o técnico recebe o do cliente. É o único caso em que contatos são trocados.
- "Atendente da área" (ex.: Quézia, que faz as visitas de marcenaria): não é consultada como profissional; recebe no WhatsApp todo pedido novo e todo fechamento da área. A IA sabe que as visitas daquela área são feitas por ela.
- Margem da central por área (na plataforma), ganho mínimo por serviço e arredondamento como uma atendente faria (R$ 387 → R$ 390).
- Sigilo: mensagem que mostraria ao profissional o valor passado ao cliente é segurada e a equipe é avisada.
- Ajuste único: desfaz se a unificação Marcos/Qézia tiver juntado a atendente Quézia (com U); Quézia na marcenaria vira atendente da área; os dois Carlos viram "só passa o contato"; Flávio fica por último na fila do chaveiro (reserva). A unificação agora só reconhece "Qézia" sem U.

## 34.30.0
- Marcenaria: "Qézia/Marco" e o Marcos são a mesma pessoa. Fica um cadastro só, marcado como "só orçamento" (o fechamento vai para a equipe), e o outro número vira número extra dele, para as respostas continuarem reconhecidas. Roda uma vez.

## 34.29.0
- Profissional "só orçamento" (cadastro do profissional): a DENIA pede só o valor, a proposta ao cliente não promete data com ele e, quando o cliente aprova (ou pede outro horário), o fechamento vai para o WhatsApp escolhido no cadastro e para a equipe no Telegram — nunca para o profissional. O caso passa para a equipe.
- A IA sabe que esse profissional não faz visita nem serviço.

## 34.28.0
- A DENIA não cobra mais o cliente sobre o orçamento ("conseguiu ver?", "quer que eu reserve?", pedido de endereço repetido): pedido da empresa, estava perturbando. Ela só atende quando o cliente escreve.
- Orçamento sem resposta: a equipe recebe um único aviso 💰 depois de 30 min (3 × FECHAR_ORCAMENTO_MIN), para ligar se quiser.
- Saiu do prompt a postura de "fechar a venda" (convite para confirmar em toda resposta).

## 34.27.0
- Cliente que pede para não receber mais mensagens ("não me mande mais mensagem", "pare de mandar", "me tira da lista"): a DENIA pede desculpas uma vez, para todos os retornos automáticos para essa pessoa e avisa a equipe (🚫, Telegram). Se o cliente escrever depois, ela responde normalmente.
- Limite geral de mensagens por iniciativa da DENIA (retornos de orçamento, "sigo acompanhando", atualização, pós-venda): no máximo 2 seguidas sem resposta por pessoa, somando todos os atendimentos, e nunca duas em menos de 10 min. Ajustável em PROATIVAS_MAX.
- Retorno de orçamento: um ciclo por pessoa, mesmo com vários atendimentos abertos.
- Na primeira execução, quem já pediu isso nos últimos 30 dias entra na lista.

## 34.26.0
- Fechar o serviço: orçamento enviado e cliente calado → 1º retorno em 10 min ("pode marcar"), 2º em mais 10 min
  (reservar o horário, oferecer ajuste) e, sem resposta, a equipe é chamada no Telegram para ligar e fechar.
  O mesmo quando o cliente aceita e não manda o endereço. Para quando o cliente responde ou a equipe entra na conversa;
  só das 8h às 21h; no máximo 4 retornos por atendimento. Tempo ajustável em FECHAR_ORCAMENTO_MIN (padrão 10).
- Instrução de fechamento para a IA: com o orçamento enviado, toda resposta conduz ao "sim" (sem inventar desconto).

## 34.25.0
- Telegram só com o indispensável: pedido de atendente/apoio, a DENIA prometeu que a equipe assume, cancelamento,
  garantia, profissional que desistiu ou sumiu com cliente esperando, caso sem profissional, aprovação que não chegou
  ao profissional, cliente sem resposta, orçamento de balcão, reunião e WhatsApp parado (não entrega / trava geral).
- Vão só para o painel (Avisos e problemas): comprovantes, valores a conferir, trava de um contato só, acompanhamento
  sem resposta, falhas pontuais de envio e profissional escrevendo sem atendimento aberto.

## 34.24.0 — 2026-12-03

### Corrigido — trava de segurança no profissional e "sem profissional disponível"
- Profissional parceiro tem trava mais larga (10 em 2 min, 25 em 10 min, 60 por hora): o pedido, as fotos do
  cliente e os recados de vários atendimentos não disparam mais a trava. Cliente continua com 4/10/25.
- Pedido barrado pela trava não conta mais como falha do profissional (que levava ao próximo e, sem mais
  ninguém, a "sem prestador"): fica programado e sai sozinho quando a contagem baixa.
- Sem profissional: a equipe recebe a lista da área com nome, telefone e o que aconteceu com cada um.

## 34.23.0 — 2026-12-03

### Corrigido — WhatsApp: cliente certo, profissional certo, nada fora de hora
- Resposta do profissional: só conta atendimento que ainda está com ele (caso não encerrado e consulta atual
  do caso). Se ele cita a mensagem ou o #número de um atendimento que já não está com ele, nada vai a outro
  cliente: a equipe confere. A trava de nome/bairro/rua também compara com os atendimentos recentes dele já fechados.
- Cobrança ao profissional: para se ele escreveu qualquer coisa depois do pedido (mesmo que a resposta tenha
  ficado sem caso), se a equipe falou com ele ou com o cliente, ou se outra consulta do caso já foi respondida.
  A lista de pendências do dia segue a mesma regra.
- Caso encerrado (equipe, DENIA ou automático): consultas sem resposta são encerradas e envios programados,
  recados guardados e avisos de espera do caso são cancelados.
- Cliente: recado guardado sai no máximo até 24 h depois (agora ligado ao caso); "sigo acompanhando" só se a
  última mensagem dele é daquele pedido e a equipe não está cuidando; pós-venda nunca para caso concluído
  automaticamente; a vigia só responde sozinha até 2 h depois (depois disso, só avisa a equipe); conversa parada
  há mais de 7 dias não absorve um pedido novo.

## 33.1.0 — 2026-10-22

### Melhorado — pede ajuda o mínimo e não repete o cliente
- A IA do cliente só chama a equipe (precisa_humano) para pedido de pessoa, reclamação séria,
  cancelamento, decisão que só a equipe toma (desconto fora da tabela, reembolso, garantia, exceção)
  ou risco. Dúvida comum: pergunta ao cliente ou confirma com o profissional.
- No mesmo atendimento, no máximo um aviso a cada 2 h no Telegram; o resto vai para Problemas.
  Sempre chegam: pedido de atendente, cancelamento, agendado, reunião, desistência e falhas da conta.
- O pedido ao profissional nunca copia frases do cliente (só o resumo).

## 33.0.0 — 2026-10-21

### Novo — profissionais editáveis pela plataforma
- A lista de profissionais sai do código e vai para o banco (`d30_prestadores`), começando pela lista
  atual. A empresa cadastra, troca o WhatsApp, diz o que cada um faz, muda a ordem ou desativa em
  Plataforma → WhatsApp → Profissionais (`GET/POST /platform/professionals`, `…/<id>/delete`).
- A IA recebe cada área com os profissionais e o que cada um faz.
- Nova área **Pequenos reparos e instalações** (pendurar quadros e espelhos, prateleiras, cortinas,
  suporte de TV, varal, montagem de móveis, furos). Montar/instalar algo pronto não vai mais para
  marcenaria sob medida.

### Melhorado — pensa como gente e fala pouco
- Regra nas IAs do cliente e do profissional: antes de responder, entender quem está falando, o que
  conversaram e o que a pessoa quer; ler comprovantes e fotos (valor, data, nome, serviço); falar o mínimo.
- Com vários atendimentos abertos e sem pista clara, uma IA lê a mensagem (e o anexo) como uma pessoa
  leria e escolhe o atendimento. Só se não der pergunta, em uma frase: "É sobre qual cliente: Tiago ou Thais?".
- Novo tipo COMPROVANTE do profissional: responde "Recebido, obrigado! ✅" e avisa a equipe com o valor.
- Pedido ao profissional mais curto.

## 32.2.1 — 2026-10-20

### Ajustado
- A pergunta do profissional fica no pedido que acabou de chegar quando os outros atendimentos com ele
  estão parados há 10 min ou mais (antes, 30 min). Cenário do print: 4 atendimentos abertos com a
  Mirella e "Qual o bairro?" 4 min depois do pedido do Tiago.

## 32.2.0 — 2026-10-20

### Corrigido — conversa com o profissional e pedido mais claro
- "Qual o bairro?" logo depois de um pedido: a DENIA entende que é sobre o pedido que acabou de mandar
  (os outros atendimentos com ele estavam parados há mais de 30 min) e não lista outros casos.
- O pedido ao profissional traz o resumo do que o cliente quer (feito pela IA) em vez de frases soltas
  copiadas do cliente, e diz quando o bairro ainda não foi informado.
- Atendimento no endereço do cliente: a DENIA pergunta o bairro uma vez antes de chamar o profissional.

## 32.1.1 — 2026-10-20

### Corrigido — Telegram da equipe na mudança para a Hostinger
- A ligação automática do Telegram da equipe troca sozinha o endereço antigo da própria IA da Central
  (ex.: `…workers.dev/telegram`) pelo novo (`…/ia/telegram`). O endereço de outro sistema continua intocado.

## 32.1.0 — 2026-10-20

### Mudado — Telegram da Central só para o que é urgente
- Vão ao Telegram só os avisos em que alguém precisa agir: cliente pediu atendente, cancelamento ou
  reclamação; sem profissional certo ou disponível; consulta/confirmação que não saiu; profissional
  desistiu ou quer mudar algo agendado; valores incertos; clientes sem resposta; WhatsApp fora do ar;
  comprovante de pagamento; serviço agendado e reuniões.
- O resto (o que o profissional ou o cliente escreveu, "nenhuma ação automática", falhas de entrega,
  janela de 24 h, número sem WhatsApp, mídia não analisada, erros técnicos, estudo e relatório do dia)
  fica registrado (`AVISO_PAINEL`) e aparece na página Problemas da plataforma (`GET /platform/avisos`).
- `TELEGRAM_AVISOS=todos` volta a mandar tudo ao Telegram.

## 32.0.0 — 2026-10-20

### Novo — a equipe conversa com a DENIA pelo Telegram da Central
- A equipe responde um aviso no grupo (ou cita o bot) e a DENIA entende pelo contexto do caso:
  consulta o profissional indicado ("isso é com a Mirella"), manda mensagem ao cliente ou ao
  profissional, pausa/retoma a conversa, muda a etapa ou só responde ("quem faz estofado?").
- Ela confirma no grupo o que fez (✅/⚠️) e, sem saber o caso ou o profissional, pergunta em vez de chutar.
- Só o grupo `TELEGRAM_CHAT_ID` é ouvido; o endereço `/telegram` exige o segredo combinado no setWebhook.
- Avisos de um caso terminam com "↩️ Responda esta mensagem para me dizer o que fazer."
- Liga sozinha uma vez por dia (sem trocar um endereço já usado por outro sistema), ou em
  `POST /api/telegram/conectar` (`{"forcar":true}` para trocar). `TELEGRAM_EQUIPE=desligado` desliga.
- Na Hostinger, o servidor informa o caminho `/ia` (cabeçalho `x-denia-prefixo`).

## 31.12.0 — 2026-10-20

### Corrigido — avisos repetidos de "mensagem não entregue" no Telegram
- Fora da janela de 24 h (a pessoa não escreve há mais de um dia): a DENIA marca o contato, para de
  tentar (as tentativas falhariam de novo) e **guarda** as mensagens; elas saem sozinhas assim que a
  pessoa responder (até 72 h). Um aviso só por pessoa por dia.
- Modelo de retomada opcional (`WHATSAPP_TEMPLATE_RETOMAR`): a DENIA manda o modelo aprovado, uma vez
  por dia, para a pessoa responder e a conversa reabrir.
- Número sem WhatsApp (131026): não tenta de novo por 7 dias (ou até a pessoa escrever); um aviso só.
- Outras falhas: um aviso por pessoa e motivo a cada 6 h. E o mesmo texto de aviso nunca chega duas
  vezes em 6 h, venha de onde vier.
- O cliente não recebe "Um momento" quando a mensagem ao profissional ficou guardada.

## 31.11.0 — 2026-10-20

### Novo — calendário com feriados e horário de reuniões
- Feriados calculados para qualquer ano: nacionais (inclusive Carnaval, Sexta-feira Santa e Corpus
  Christi, que mudam de data), estaduais do RJ (São Jorge) e municipais do Rio (São Sebastião).
  Quarta-feira de Cinzas só a partir das 14h; 24/12 e 31/12 só até 12h.
- A IA recebe os próximos 21 dias com o dia da semana certo, os feriados e o horário de reuniões,
  para nunca errar "terça que vem".
- Trava no código: reunião em feriado, domingo, horário passado ou fora do horário não é registrada;
  o cliente recebe o motivo e o próximo horário possível.
- A confirmação ao cliente sempre traz o dia da semana e a data registrados (se a IA errar o dia, a
  frase é corrigida).
- Horário de reuniões: secret opcional `REUNIAO_HORARIO` (padrão `seg-sex 08:00-18:00; sab 08:00-12:00`).

## 31.10.0 — 2026-10-20

### Corrigido — conversa com o profissional (equipe) sem contexto e repetitiva
- Com mais de um atendimento aberto, a DENIA segue o atendimento de que o profissional já estava falando
  (se nada de outro atendimento foi trocado com ele depois). Sem pista, pergunta "de qual atendimento?"
  **uma vez a cada 6 h**; depois disso avisa a equipe no Telegram em vez de repetir.
- Nomes curtos ("Bia", "Ana") passam a identificar o atendimento.
- Nunca manda ao profissional a mesma mensagem que acabou de mandar: se ia repetir, avisa a equipe.
- A IA do profissional lê o que o cliente escreveu no atendimento e o resumo do caso ("do que se trata?").
- Novo tipo **ENCAMINHAR**: links, opções e informações que o profissional quer mandar ao cliente vão ao
  cliente certo, com os links inteiros, e o profissional recebe "Pronto, enviei para Fulano ✅".
  Telefone, documento e valor fora dos autorizados não passam.

### Novo — reuniões online avisadas no Telegram da Central
- Quando a DENIA combina dia e horário de uma reunião online com o cliente (e o treinamento permite),
  registra em `d30_reunioes` e avisa o Telegram da Central (cliente, dia, hora e assunto). Remarcar e
  cancelar também avisam. Lembrete cerca de 1 hora antes.
- A IA vê as reuniões já marcadas do cliente e não duplica.

## 31.9.0 — 2026-10-16

### Corrigido — o banco (D1) estourava o limite diário de leitura do plano gratuito
- A preparação das memórias varria a tabela inteira de mensagens (6 meses) a cada 5 minutos.
  Agora roda no máximo a cada 30 min e acha os clientes pelo índice da fila (últimas 24 h).
- Novo índice `mensagens(empresa_id, criado_em)`.
- Saúde e métricas sem varrer o histórico (envios 24 h por `d30_saidas`; clientes novos por `pessoas`).

## 31.8.0 — 2026-10-15

### Novo — modo guia de lojas (`MODO=guia`), para shoppings e centros comerciais
- Menu do WhatsApp com botões e listas oficiais: Produtos / Serviços / Falar com alguém → categorias
  (9 por página + "Mais opções") → lojas com local e link do WhatsApp de cada uma → Menu inicial /
  Voltar / Finalizar (com a rede social). **Botões e listas não usam IA.**
- Pergunta escrita: primeiro busca por palavra (nome e palavras-chave da categoria), sem IA; só na
  dúvida usa a IA com o modelo escolhido no painel (ex.: gpt-5-nano), com no máximo 200 tokens.
- Cada busca vai ao Telegram (nome, número, o que buscou e as lojas indicadas; 1 aviso por hora por
  pessoa e categoria) e fica em `d30_guia_buscas` para as métricas.
- "Falar com alguém": a DENIA pausa a conversa e avisa a equipe.
- Rotas: `/platform/guide` (lojas, categorias e mensagens), `config`, `categories`, `stores`,
  `import` (planilha), `stats?de&ate` (por dia, categoria, via, contatos e horários) e `test`
  (simulação sem enviar nada).

## 31.7.0 — 2026-10-15

### Novo
- `/platform/metrics?de&ate`: métricas do atendimento — contatos (novos e recorrentes), mensagens,
  tempo de resposta (mediana e 90%) da DENIA e da equipe, parte respondida pela DENIA, conversas sem
  resposta, mapa de horários (dia × hora, Brasília), atendimentos por etapa e serviço, funil
  (aberto → profissional → agendado → concluído), profissionais (consultas, respostas, confirmações,
  tempo de resposta, valor) e entregas.
- Resumo de entregas sabe quando o problema já foi resolvido (`falhas_pendentes`, `ultima_entrega_ms`):
  falhas antigas seguidas de entregas confirmadas não geram mais aviso.

## 31.6.0 — 2026-10-15

### Corrigido — a DENIA não sabia o que a equipe combinou por fora
- Mensagem da equipe pelo celular (ex.: "Serviço agendado… data… valor") agora é ligada ao
  atendimento certo e a IA relê o caso e atualiza a etapa (AGENDADO etc.) e a consulta ao profissional.
- Antes de responder um profissional, se a equipe mexeu no caso depois da consulta, a DENIA relê tudo e
  atualiza o caso primeiro — não pergunta mais "consegue pegar? qual o valor?" de algo já agendado.
- Serviço já agendado: a DENIA responde o profissional como alguém da equipe (curto, com os dados certos);
  só chama a equipe se ele quer remarcar, cancelar ou relata problema. "Ok"/"combinado" não geram resposta.

### Novo — estudo diário e pesquisa semanal
- Toda noite (depois das 21h) relê as conversas do dia, dá uma nota, lista os próprios erros e escreve
  lições que passam a valer no atendimento seguinte (campo `licoes_diarias` do treinamento, versionado,
  até 30 lições). Conhecimento novo (preço, serviço, regra) vai para Aprendizados e só vale aprovado.
- Uma vez por semana pesquisa na internet boas práticas de atendimento com empatia e transforma em lições.
- `/platform/study` (relatórios e lições) e `/platform/study/run` (estudar agora).
- Respostas mais curtas e humanas: 1 a 2 frases, no máximo 1 pergunta, no jeito da equipe.

## 31.5.0 — 2026-10-15

### Novo — memória completa do cliente
- Antes de responder, a DENIA lê o DOSSIÊ do contato: um resumo de TODA a relação desde o primeiro
  contato (meses atrás) — nome, endereços, serviços anteriores, profissional, valores, pendências,
  reclamações, comportamento — além das últimas 60 mensagens. Cliente antigo nunca é tratado como novo.
- O dossiê é gerado quando a pessoa tem mais mensagens do que cabem no histórico e é atualizado a
  cada ~80 mensagens novas (tabela `d30_dossie`). No plano gratuito ele é preparado em segundo plano
  (tick a cada 5 min / cron); enquanto não existe, a IA recebe as primeiras mensagens da relação.

### Corrigido — profissional com mais de um atendimento
- Quando o profissional responde a uma mensagem (inclusive as que a equipe manda pelo celular, como
  "Serviço agendado: nome, endereço, bairro…"), a DENIA descobre o atendimento pelo contexto: a
  mensagem citada, o nome do cliente, o bairro, o endereço e o serviço. Confirmações simples
  ("ok", "combinado") não geram pergunta. Se ainda houver dúvida, pergunta como gente: "é sobre o
  atendimento de Maria em Botafogo ou de João na Tijuca?" — nunca pede número de caso.
- Número de caso é interno: não aparece mais em nenhuma mensagem para profissionais ou clientes
  (vira "o atendimento de Maria (Botafogo)").

## 31.4.0 — 2026-10-15

### Corrigido (mensagens em massa quando o cron era ligado)
- A DENIA respondia sozinha mensagens de até 12 h atrás (com pedido de desculpas). Com o cron
  desligado por horas, ligar o cron fazia ela escrever para dezenas de clientes de uma vez —
  inclusive quem a equipe já tinha atendido. Agora:
  - só responde sozinha o que tem até 30 min (`ATRASO_MAXIMO_MIN` muda isso);
  - nunca responde se alguém da equipe já escreveu para a pessoa depois da mensagem;
  - no máximo 3 respostas atrasadas por execução; o resto só é registrado e a equipe recebe UM aviso;
  - a fila de envio descarta respostas com mais de 15 min (aparecem como não enviadas no painel);
  - mensagens programadas para profissionais não saem se a equipe já cuidou do caso.
- Novo `/platform/tick`: a plataforma chama a cada 5 min para enviar a fila e responder o que é
  recente, então o cron do motor pode ficar desligado.

## 31.3.0 — 2026-10-15

### Corrigido (respostas que não saíam: "Too many subrequests")
- No plano gratuito da Cloudflare cada execução pode fazer só 50 chamadas externas, e cada consulta
  ao banco conta. As versões novas faziam 35–90 por mensagem e o envio ao WhatsApp, no fim, era
  recusado. Agora cada execução conta as próprias chamadas: perto do limite, a resposta vai para a
  fila de envio (`d30_saida_fila`) e o cron envia no minuto seguinte — nada se perde. Se nem o
  banco estiver disponível, a fila usa o KV.
- Menos chamadas por mensagem: criação do esquema numa chamada só, travas de envio numa consulta
  (eram 4), pessoa e pausa lidas uma vez por execução, registro do envio em lote, contabilidade
  da IA e Telegram cedem a vez quando falta orçamento.
- Mensagens que estouram o limite voltam para a fila do cron (antes viravam erro e tentavam de
  novo na mesma execução, gastando o dobro).
- O cron envia primeiro a fila e só faz as tarefas pesadas (aprendizado, relatório, revisão de
  casos) se sobrar orçamento.
- O esquema não era atualizado em bancos existentes (versão do esquema parada em 30.3): as tabelas
  das versões 31.x agora são criadas.
- No plano pago, defina `LIMITE_CHAMADAS=900`.

## 31.2.0 — 2026-10-15

### Corrigido (WhatsApp "respondendo" sem chegar)
- A Meta aceitar a mensagem não quer dizer que ela foi entregue. O motor agora lê as confirmações
  de entrega do webhook (enviada → entregue → lida, ou falhou com o motivo) e guarda cada uma
  (tabela `d30_entregas`).
- Falha de entrega: o motivo em português (pagamento, número sem WhatsApp, 24 h, token, número
  bloqueado…), aviso à equipe no Telegram e evento no caso. Falhas passageiras da Meta são
  reenviadas uma vez sozinhas.
- Bloqueio da conta (pagamento, token, número): alerta crítico e `entrega_bloqueada` no
  `/platform/status`; some sozinho na próxima entrega confirmada.
- Vigia: mensagens aceitas sem nenhuma confirmação por horas geram aviso (webhook sem o campo
  "messages").
- Diagnóstico completo do número (status, plataforma, modo de teste, qualidade, nome) e, com
  `WHATSAPP_WABA_ID`, da conta (pagamento, saúde de envio).
- `/platform/conversations/:id` devolve a entrega de cada mensagem; `/platform/usage` traz
  mensagens por dia (IA e equipe, do histórico permanente), contatos, atendimentos abertos e
  concluídos e entregas.

## 31.1.0 — 2026-10-14

### Novo
- Consumo e custos: cada chamada à OpenAI (respostas do atendimento e transcrição de áudios)
  é somada por dia e modelo (tabela `d30_uso`).
- `/platform/usage?de&ate`: consumo da IA, mensagens recebidas e enviadas por dia e, com a
  variável opcional `WHATSAPP_WABA_ID`, o custo do WhatsApp cobrado pela Meta (pricing_analytics,
  por categoria: marketing, utilidade, serviço, autenticação). O painel mostra em Consumo e custos.

## 31.0.0 — 2026-10-14

### Novo
- Revisão da etapa pela IA: a DENIA lê tudo o que aconteceu no caso (cliente, profissional,
  mensagens da equipe, resumos de ligação e eventos) e descobre a etapa real — agendado, em
  andamento, concluído, cancelado… Com confiança ALTA move o caso sozinha; senão, deixa a
  sugestão. Roda sozinha a cada 30 min nos casos parados há mais de 6 h
  (`/platform/cases/:id/review` para revisar sob demanda).
- Nova etapa EM_ANDAMENTO (serviço sendo feito).
- `/platform/cases` devolve até 1.000 casos, com a última revisão da IA de cada um.

## 30.9.0 — 2026-10-14

### Novo
- Diagnóstico completo em `/platform/status` (o painel mostra em WhatsApp → Diagnóstico):
  última mensagem recebida, erros e falhas de entrega das últimas 24 h, respostas enviadas,
  webhooks recusados por assinatura (META_APP_SECRET diferente do app) e, com `?completo=1`,
  teste real do token do WhatsApp e da chave da OpenAI.

## 30.8.0 — 2026-10-14

### Novo
- Triagem de avaliações do Google (pela DENIA Platform): `/platform/clients/match` diz se quem
  avaliou está na base de clientes (contatos do WhatsApp e cadastro importado) — só sim, não ou
  talvez, sem devolver telefone nem outros dados.

## 30.7.0 — 2026-10-13

### Novo
- Resumo de ligação: a equipe registra pelo painel (Conversas → "Registrar ligação") o que foi
  combinado por telefone com cliente ou profissional; entra no histórico como informação
  confirmada e a DENIA passa a considerar (endpoint `/platform/conversations/:id/note`).
- Mensagens aos profissionais escritas como uma pessoa da equipe no WhatsApp (saudação pelo
  horário, nome, frase corrida), sem cara de formulário. O número do caso continua no fim.
- Atendimento ao cliente: "a arte de atender" — escuta, espelhar o tom do cliente, variar as
  frases, uma coisa por vez, cliente irritado, venda natural; só afirma o que tem certeza
  (na dúvida, confirma e chama a equipe); não fala de assuntos fora do atendimento; não se
  apresenta como robô, mas não nega ser assistente virtual se perguntarem com sinceridade.

### Corrigido
- Nenhuma conversa sem resposta: mensagens que chegam atrasadas (até 12 h) agora são
  respondidas com um pedido de desculpas pela demora (antes, com mais de 15 min, ficavam sem
  resposta); se alguém da equipe já respondeu depois, a DENIA não repete.
- Falha passageira (rede, banco, IA) ao processar: a DENIA tenta mais uma vez antes de
  desistir e avisar a equipe.

## 30.4.0 — 2026-10-08

### Novo
- Ponte contínua cliente ↔ profissional: depois do orçamento (ou já agendado), cada dúvida do
  cliente que só o profissional sabe responder (material, garantia, prazo, detalhes) vai ao
  profissional com o número do caso; a resposta dele volta ao cliente. Repete quantas vezes
  for preciso, até não haver mais dúvidas.

### Corrigido
- Uma resposta só, não importa quantas mensagens o cliente mande: a DENIA espera ele parar de
  escrever (15 s) e, se chegar mensagem nova enquanto ela pensa, descarta a resposta em
  preparo e responde tudo junto (espera máxima de 3 minutos).

## 30.3.0 — 2026-10-08

### Novo
- Aprendizado com o histórico (últimos 6 meses): a DENIA lê as conversas antigas aos poucos
  (um lote por minuto, no cron, para caber no plano gratuito), com telefones mascarados, e
  gera **sugestões**: respostas padrão, preços praticados, quem atende o quê, regras, frases
  típicas das atendentes e informações da empresa. Nada entra no treinamento sem aprovação.
  Aprovadas vão para o novo campo **APRENDIZADOS** (ou para EXEMPLOS, no caso de estilo).
- Importação do cadastro de clientes exportado do sistema das atendentes (planilha/CSV), até
  500 linhas por envio. A ficha importada entra no contexto da conversa como dado oficial.
- API para a DENIA Platform (token `DENIA_PLATFORM_SERVICE_TOKEN`): `/platform/learning`,
  `/platform/learning/start`, `/platform/learning/suggestions`, `/platform/import/clients` e
  `/platform/pause` (pausa geral pelo painel).
  Com isso, o treinamento passa a ser feito pela plataforma.

## 30.2.1 — 2026-10-08

- Senha do painel passa a ser opcional: sem o secret PAINEL_SENHA, `/chat`, `/treinar` e
  `/api/saude` abrem direto, como na versão antiga.

## 30.2.0 — 2026-10-08

### Corrigido
- Eletrodoméstico/aparelho com defeito (inclusive queimado ao ligar em 110/220 V) nunca vai
  para o eletricista. Ar, geladeira e lava e seca vão para a assistência técnica; outros
  aparelhos (micro-ondas, air fryer, TV…) vão para a equipe decidir.
- A categoria passa a ser decidida pela IA seguindo o TREINAMENTO; o código só confirma ou barra.
  Se a IA não tiver certeza (confiança ALTA) ou discordar das regras, nenhum prestador é
  consultado e a equipe é avisada.
- Cliente antigo: o contexto inclui "cliente desde", atendimentos anteriores (com valores) e as
  últimas 60 mensagens. A DENIA não trata cliente antigo como novo.
- Valor: se o prestador mandar mais de um valor ("400 ou 500"), a DENIA pergunta o total antes
  de passar ao cliente; se continuar ambíguo, nada vai ao cliente e a equipe é avisada.
- A consulta ao prestador inclui as palavras do próprio cliente, para não haver distorção.
- Painel: login por página com senha (PAINEL_SENHA, mínimo 8 caracteres) e sessão de 30 dias,
  no lugar da janela de usuário/senha do navegador.

### Novo
- A DENIA imita o jeito das atendentes: usa como exemplo as mensagens reais que a equipe envia pelo app.
- Integração com a plataforma de cadastro: envio de clientes e atendimentos para
  PLATAFORMA_API_URL (mesmo contrato da versão anterior) e leitura da ficha do cliente em
  CRM_CONSULTA_URL.

## 30.1.0 — 2026-10-07

### Corrigido (problemas relatados em produção)
- Rajadas de mensagens: trava de segurança em todo envio real — no máximo 4 mensagens em
  2 min, 10 em 10 min e 25 por hora para o mesmo contato, e 150 em 10 min no total. Ao
  atingir o limite, os envios param e a equipe recebe UM aviso.
- Contingência (D1 fora do ar) reescrita: agrupa mensagens seguidas; no máximo 1 resposta a
  cada 2 min por contato; nunca responde prestadores nem a equipe (lista do D1 guardada no KV
  e variável EQUIPE_TELEFONES); não responde mensagens atrasadas; não repete a última frase.
- Telegram: aviso de contingência no máximo 1 vez por hora (antes era 1 por mensagem); teto de
  12 alertas por hora no total.
- Bairro perguntado várias vezes: a DENIA não pergunta bairro por iniciativa própria e nunca
  repete uma pergunta (bairro, endereço, serviço, nome, modelo, foto, horário) já feita na
  conversa; resposta curta logo após uma pergunta é registrada como o dado perguntado.

### Novo
- Botão "PAUSAR DENIA" no painel /chat e variável DENIA_PAUSADA=true: param todos os envios
  automáticos reais.

## 30.0.0 — 2026-10-07

Substitui o Worker v29.x por um motor reescrito em torno de uma máquina de estados durável.
Compatível com as tabelas existentes do D1 (histórico preservado).

### Corrigido
- Perda de contexto e reabertura de casos: estado do caso (`d30_casos`) com etapas e fatos;
  importação automática de casos antigos; caso AGENDADO nunca volta para coleta.
- Perguntas repetidas: guarda determinística bloqueia perguntar de novo serviço, bairro,
  endereço e nome registrados; "ok/obrigado" sem pergunta pendente não geram resposta.
- Promessas sem ação: "enviamos/consultamos/agendado/confirmado/cancelado" só depois de a ação
  ter acontecido (message id da Meta).
- Envios sem mensagem nova: nada é enviado por cron, exceto consultas aceitas à noite e
  enviadas às 8h (até 16 h depois); mensagens atrasadas mais de 15 min não são respondidas.
- Prestador tratado como cliente: lista oficial por telefone (inclusive wa_id sem o nono dígito)
  tem precedência; técnicos do D1 também nunca entram no fluxo de cliente.
- Prestador errado / nomes duplicados: roteamento por telefone + área, palavras-chave
  determinísticas antes da sugestão da IA.
- Mistura de casos: consulta por caso (`d30_consultas`) com "Caso #N"; vínculo pela mensagem
  citada (context.id); pergunta qual caso quando houver mais de um.
- Valor inventado / markup: valor só conta se o prestador escreveu o número; pergunta se é
  final ou só a parte dele; acréscimo configurável (`MARKUP_PERCENT`).
- Confirmação indevida: AGENDADO só com confirmação do prestador depois do aceite do cliente.
- Cancelamento: nunca automático; vira alerta para a equipe.
- Cobertura de região, bairro como requisito de orçamento, bairro em serviço de balcão, CPF e
  telefones: frases bloqueadas antes do envio.
- Cota do D1: consultas indexadas, sem varreduras no cron, sem migrações repetidas; KV grava
  só quando a etapa muda.
- Treinamento: versionado, edição parcial, restauração, nunca esvazia campo sem confirmação.
- Segurança: painéis com senha (`PAINEL_SENHA`), verificação da assinatura da Meta
  (`META_APP_SECRET`), rota pública de envio removida, conversão automática de "Mirella" removida.

### Removido
- Comandos da equipe por WhatsApp (camadas v10–v15).
- Ponte KV por prestador (v29.1–v29.6) e fluxo de pendências legado.

### Rollback
Cloudflare → Worker → Deployments → versão anterior → Rollback. As tabelas `d30_` não interferem na v29.
