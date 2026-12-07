/**
 * Novidades: o que mudou no Line, escrito para quem usa.
 *
 * Como acrescentar uma nota (todo commit que muda algo visível ao usuário):
 * - Coloque a nota nova NO TOPO da lista (a mais nova primeiro). O `id` é a data
 *   (AAAA-MM-DD); ele liga a nota aos comentários e reações, então nunca mude o id
 *   de uma nota publicada.
 * - Se já existe uma nota com a data de hoje, só acrescente tópicos nela.
 * - Cada tópico tem um título curto e um texto de uma ou duas frases.
 * - Fale do que muda na experiência, sem detalhes técnicos: nada de nomes de
 *   bibliotecas, bancos, serviços, arquivos ou protocolos.
 *   Ruim: "trocamos o banco de dados que guarda suas fotos por um serviço externo".
 *   Bom: "A forma como suas fotos são salvas ganhou uma nova estrutura, pensando
 *   na qualidade e na agilidade do seu dia a dia."
 * - Use "Conversa", nunca "Thread". Português do Brasil.
 */

/** Ícones disponíveis para os tópicos (veja ICONS em components/PatchNotes.tsx). */
export type PatchIcon =
  | 'mic'
  | 'headphones'
  | 'mouse'
  | 'eye'
  | 'pause'
  | 'image'
  | 'volume'
  | 'window'
  | 'zap'
  | 'clock'
  | 'monitor'
  | 'refresh'
  | 'sparkles'
  | 'message'
  | 'shield'
  | 'wrench';

export type PatchTopic = { icon: PatchIcon; title: string; text: string };

export type PatchNote = {
  /** Data da versão, AAAA-MM-DD. Também é o id usado nos comentários e reações. */
  id: string;
  /** Título da versão. */
  title: string;
  /** Frase de abertura. */
  intro: string;
  /** Destaques: aparecem grandes, em cartões. */
  highlights: PatchTopic[];
  /** Melhorias no dia a dia. */
  improvements?: PatchTopic[];
  /** O que foi corrigido. */
  fixes?: PatchTopic[];
};

export const PATCH_NOTES: PatchNote[] = [
  {
    id: '2026-12-07',
    title: 'Som e imagem juntos nas chamadas',
    intro: 'Voz, câmera e transmissão agora chegam no mesmo tempo, e transmitir pesa menos no seu jogo.',
    highlights: [
      {
        icon: 'eye',
        title: 'Voz e câmera em sincronia',
        text: 'Com a câmera ligada, a voz de quem fala chega junto com o movimento da boca, sem aquela sensação de som adiantado.',
      },
      {
        icon: 'monitor',
        title: 'Som do jogo junto com a imagem',
        text: 'Na transmissão de tela, o som do jogo ou do app que você compartilha chega para quem assiste no mesmo momento da imagem.',
      },
    ],
    improvements: [
      {
        icon: 'zap',
        title: 'Transmitir pesa menos no jogo',
        text: 'Enquanto você transmite, o jogo passa na frente e a transmissão usa menos do seu computador, para o FPS cair bem menos.',
      },
    ],
  },
  {
    id: '2026-12-06',
    title: 'Papel de parede do canal de voz no lugar certo',
    intro: 'O fundo do canal de voz agora fica exatamente como você quer.',
    highlights: [
      {
        icon: 'image',
        title: 'Ajuste o papel de parede do canal',
        text: 'Ao escolher a imagem do canal de voz, você pode arrastar e dar zoom, igual à capa do perfil, e as imagens animadas continuam animadas. Use "Ajustar imagem" a qualquer momento para reenquadrar.',
      },
      {
        icon: 'refresh',
        title: 'Gire suas imagens',
        text: 'Foto do perfil, capa, fundo do cartão na chamada e papel de parede do canal de voz agora podem ser girados no editor, com os botões ao lado do zoom. A foto que saiu de lado fica em pé num clique.',
      },
    ],
    fixes: [
      {
        icon: 'eye',
        title: 'Sua atividade fica só com você quando quiser',
        text: 'Ao desligar "Compartilhar minha atividade", o jogo que você está jogando some na hora da Atividade e do perfil para todo mundo, inclusive para quem já estava vendo. O mesmo vale ao esconder um servidor ou um jogo.',
      },
    ],
  },
  {
    id: '2026-12-05',
    title: 'Seu fundo na chamada do jeito certo',
    intro: 'Agora dá para enquadrar a imagem do seu cartão na chamada de voz antes de entrar.',
    highlights: [
      {
        icon: 'image',
        title: 'Ajuste o fundo do cartão',
        text: 'Ao escolher a imagem de fundo do seu cartão na chamada, você pode arrastar e dar zoom, igual à capa do perfil, e as imagens animadas continuam animadas. Sua foto fica no centro para você ver exatamente como os outros vão te ver.',
      },
    ],
    fixes: [
      {
        icon: 'volume',
        title: 'O som do seu jogo fica como está',
        text: 'Entrar numa partida com a chamada aberta não abaixa mais o volume do jogo nem dos outros programas. Você ouve o jogo e os amigos no volume que escolheu, e pode mudar isso em Configurações, Aplicativo, "Manter o volume dos outros apps".',
      },
    ],
  },
  {
    id: '2026-12-02',
    title: 'Ache qualquer mensagem pela data',
    intro: 'A busca de mensagens ficou mais esperta para encontrar aquela conversa antiga.',
    highlights: [
      {
        icon: 'sparkles',
        title: 'Emojis do seu servidor',
        text: 'Cada servidor agora pode ter os próprios emojis, estáticos ou animados. É só digitar :nome: ou escolher no seletor para usar nas mensagens e reações, e quem gerencia o servidor pode dar um som curto para o emoji, que toca quando alguém clica nele.',
      },
      {
        icon: 'image',
        title: 'Figurinhas do servidor',
        text: 'Cada servidor agora pode ter as próprias figurinhas: paradas, animadas e, nas duas, com um áudio curto que toca quando alguém clica nela. Quem gerencia o servidor envia em Configurações do servidor, Figurinhas, e todo mundo manda pelo novo botão ao lado do GIF, inclusive nas conversas privadas. Clique duas vezes numa figurinha para vê-la em destaque. Também dá para criar uma figurinha animada a partir de um trecho de vídeo, com ou sem o som dele.',
      },
      {
        icon: 'eye',
        title: 'Estatísticas do servidor',
        text: 'Quem é dono de um servidor ganhou a aba Estatísticas nas configurações: veja quem entrou e quem saiu, quantas mensagens e quanto tempo de voz rolaram, os horários de pico e os canais e as pessoas mais ativas nos últimos 7, 30 ou 90 dias.',
      },
      {
        icon: 'shield',
        title: 'Boas-vindas e escolha de cargos',
        text: 'Quem entra num servidor agora pode responder algumas perguntas sobre o que curte e ganha os cargos das respostas sozinho. O dono monta as perguntas em Config. do servidor, na aba Boas-vindas, e quem já está no servidor escolhe os seus em "Escolher cargos", no menu do servidor.',
      },
      {
        icon: 'sparkles',
        title: 'Canal de boas-vindas',
        text: 'Em Notas e Atualizações agora tem o canal Boas-vindas: o Agente dá oi para quem chega e um tchauu para quem sai. Na aba Boas-vindas das configurações você escreve as mensagens com tags como {membro} e {servidor}, e quem acabou de chegar ganha ali mesmo o botão para escolher os próprios cargos.',
      },
      {
        icon: 'clock',
        title: 'Lembrete dos eventos',
        text: 'Marcou Vou num evento do servidor? O Line avisa 15 minutos antes e de novo quando ele começa, com um botão para entrar direto na call do evento.',
      },
      {
        icon: 'clock',
        title: 'Buscar por data',
        text: 'Na busca do servidor ou da conversa privada, use os filtros durante:, antes: e depois: e escolha o dia num calendário, ou digite hoje, ontem ou uma data como 25/12/2026. Dá para juntar com de: para achar o que uma pessoa disse num dia específico.',
      },
      {
        icon: 'headphones',
        title: 'Música do Agente na chamada privada',
        text: 'Numa chamada privada, digite /play com o link ou o nome da música e o Agente toca para todo mundo da chamada. Quem está na chamada pode pausar, pular, voltar e parar sem votação.',
      },
      {
        icon: 'shield',
        title: 'Conta oficial do Line',
        text: 'Avisos importantes sobre a sua conta agora chegam numa conversa privada com a conta oficial do Line, que tem o selo OFICIAL. Ela avisa, por exemplo, quando a sua senha ou o seu email mudam, e ninguém consegue se passar por ela.',
      },
      {
        icon: 'zap',
        title: 'Enquete rápida na chamada',
        text: 'No canal de voz ou na chamada privada, toque no botão de enquete, escreva a pergunta, coloque até 5 opções e escolha um tempo curto. A enquete aparece para todo mundo da chamada, cada um vota com um clique e o resultado vai mudando ao vivo até o tempo acabar.',
      },
      {
        icon: 'clock',
        title: 'Enquetes com prazo',
        text: 'Ao criar uma enquete no chat, escolha até quando dá para votar: de 1 hora até 1 semana, ou sem prazo. A enquete mostra quanto tempo falta, quem criou pode encerrar antes e, no fim, a opção vencedora ganha um troféu.',
      },
      {
        icon: 'message',
        title: 'Canal fórum',
        text: 'Um tipo novo de canal: cada post tem título, tags e a própria conversa. Busque pelo título, filtre por tag e ordene por atividade ou data, ótimo para dúvidas, ideias e guias.',
      },
      {
        icon: 'clock',
        title: 'Mensagens agendadas',
        text: 'No + da caixa de texto, escolha Agendar mensagem, escreva e marque o dia e a hora: ela sai sozinha, mesmo com o Line fechado. Em cima da caixa aparecem as que estão esperando, para editar, enviar na hora ou cancelar.',
      },
      {
        icon: 'clock',
        title: 'Lembrar-me desta mensagem',
        text: 'Clique com o botão direito numa mensagem e escolha Lembrar-me, como em 1 hora ou amanhã às 9h. Na hora marcada o Line te avisa e leva você direto até ela. Tudo fica na página Salvos, na aba Lembretes.',
      },
      {
        icon: 'mic',
        title: 'Canal palco',
        text: 'Crie um canal do tipo Palco para lives e eventos: só quem está no palco fala, e a plateia ouve e levanta a mão para pedir a vez. Quem modera chama as pessoas para o palco e manda de volta para a plateia com um clique. Dá para ligar o modo palco num canal de voz que já existe, em Editar canal.',
      },
    ],
    improvements: [
      {
        icon: 'image',
        title: 'Editor de vídeo das figurinhas',
        text: 'Ao criar uma figurinha a partir de um vídeo, agora você assiste à prévia, escolhe o trecho com precisão, enquadra e aproxima a parte do vídeo que quer usar e escolhe à parte o trecho do som, ou deixa sem som.',
      },
      {
        icon: 'message',
        title: 'Post do fórum em destaque',
        text: 'Ao abrir um post de fórum, o título, quem postou, as tags e o texto com as fotos aparecem num cartão no topo, separado das respostas logo abaixo.',
      },
      {
        icon: 'monitor',
        title: 'Cada um assiste na qualidade que a internet aguenta',
        text: 'Em chamadas com três pessoas ou mais, quem está com a internet fraca recebe a transmissão numa versão mais leve e continua assistindo sem travar, enquanto o resto da sala segue na qualidade cheia.',
      },
      {
        icon: 'zap',
        title: 'Números da transmissão em chamadas cheias',
        text: 'O painel de estatísticas da transmissão agora também mostra resolução, FPS, perda e atraso nas chamadas com três pessoas ou mais, tanto para quem transmite quanto para quem assiste.',
      },
      {
        icon: 'monitor',
        title: 'Transmitir sem pesar no seu jogo',
        text: 'No app do Windows, a imagem da sua tela agora é preparada pela placa de vídeo antes de sair. O seu computador fica mais livre para o jogo ou aplicativo que você está usando, e a transmissão roda mais leve e estável, principalmente em monitores 1440p e 4K.',
      },
      {
        icon: 'zap',
        title: 'Transmissão que começa no clique',
        text: 'Escolheu a tela e clicou em transmitir: pronto, já está ao vivo. O Line deixa tudo preparado enquanto você escolhe o que mostrar, então não tem mais espera para começar, nem em chamadas cheias.',
      },
      {
        icon: 'message',
        title: 'Menções mais certeiras',
        text: 'Ao digitar só @, o agente do servidor continua aparecendo em primeiro. Começou a escrever um nome depois do @? A lista mostra primeiro quem mais combina com o que você digitou, e o agente só aparece se o nome dele bater.',
      },
      {
        icon: 'shield',
        title: '15 dias para voltar',
        text: 'Pediu para excluir a sua conta? Ela fica inativa por 15 dias antes de ser apagada de vez. Se mudar de ideia, é só entrar de novo dentro desse prazo que tudo volta como estava, e a conta oficial do Line avisa que a sua conta foi restaurada.',
      },
      {
        icon: 'volume',
        title: 'Recorte de áudio com zoom',
        text: 'Ao enviar um efeito sonoro ou o áudio de uma figurinha, dá para aproximar a faixa com a roda do mouse ou com os botões de zoom, e o Line aproxima sozinho quando você insiste em ajustar um ponto. As alças mostram o tempo exato, as setas fazem ajuste fino e, ao soltar, você ouve na hora como ficou o começo ou o fim do corte.',
      },
      {
        icon: 'shield',
        title: 'Atualização que não deixa o Line sumir',
        text: 'Se uma atualização não conseguir terminar de instalar, o Line abre normalmente na versão de antes e avisa você, com as opções de tentar de novo ou baixar o instalador completo. Antes ele podia fechar e não abrir mais.',
      },
      {
        icon: 'refresh',
        title: 'Mais recentes ou mais antigas',
        text: 'Nos resultados da busca, escolha se quer ver primeiro as mensagens mais recentes ou as mais antigas.',
      },
    ],
    fixes: [
      {
        icon: 'zap',
        title: 'Ao vivo na hora para todo mundo',
        text: 'Em chamadas com três pessoas ou mais, o aviso de que você está ao vivo demorava um instante para aparecer para os outros. Agora ele aparece no mesmo clique, e seus amigos já podem entrar para assistir.',
      },
      {
        icon: 'image',
        title: 'Aviso de figurinha legível',
        text: 'Quando alguém manda uma figurinha, a notificação agora diz "Enviou uma figurinha" em vez de mostrar um código estranho.',
      },
      {
        icon: 'message',
        title: 'Seta para cima depois de uma figurinha',
        text: 'Apertar a seta para cima para editar a última mensagem não tenta mais abrir uma figurinha: vai direto para a sua última mensagem de texto.',
      },
      {
        icon: 'monitor',
        title: 'Transmissão sem "Carregando" piscando',
        text: 'Assistindo à tela de alguém, o aviso de carregando podia ficar aparecendo e sumindo por cima da imagem. Agora a transmissão fica firme na tela enquanto você assiste.',
      },
      {
        icon: 'zap',
        title: 'Transmissão começa rápido e com imagem nítida',
        text: 'Em chamadas com mais gente, a transmissão podia demorar para começar e chegar borrada para quem tem monitor grande. Agora ela começa na hora e chega na qualidade que você escolheu.',
      },
      {
        icon: 'wrench',
        title: 'O Line volta a abrir depois de entrar',
        text: 'Na atualização de hoje, o app podia travar logo depois do login e mostrar uma tela de erro no lugar das suas conversas. Isso foi corrigido.',
      },
      {
        icon: 'refresh',
        title: 'Nada de tela preta com erro em inglês',
        text: 'Se alguma coisa der errado ao abrir ou usar o Line, agora aparece uma tela do próprio Line explicando o que houve, com um botão para tentar de novo. Suas conversas continuam a salvo.',
      },
      {
        icon: 'wrench',
        title: 'Aviso de atualização que não falhou',
        text: 'Quem atualizou o Line hoje podia ver um aviso de que a atualização não tinha terminado de instalar, mesmo tendo dado tudo certo. O aviso falso sumiu.',
      },
    ],
  },
  {
    id: '2026-12-01',
    title: 'Canais de voz em ordem',
    intro: 'Ficou mais fácil achar quem está na chamada.',
    highlights: [
      {
        icon: 'headphones',
        title: 'Limite de pessoas no canal de voz',
        text: 'Em Editar canal, escolha quantas pessoas podem ficar no canal de voz ao mesmo tempo, de 1 a 99, ou deixe sem limite. A lista de canais mostra quantos lugares já estão ocupados (como 2/5) e, com o canal cheio, aparece um aviso no topo. Quem pode mover membros continua entrando e pode levar outras pessoas para lá.',
      },
      {
        icon: 'monitor',
        title: 'Transmissões que aguentam a sala cheia',
        text: 'Em chamadas com três pessoas ou mais, a sua tela chega para todo mundo com a mesma qualidade, sem pesar mais na sua internet nem no seu computador a cada pessoa que entra para assistir.',
      },
      {
        icon: 'sparkles',
        title: 'Emojis com dois pontos',
        text: 'Digite dois pontos e o começo do nome do emoji, em português ou em inglês (como :chave: ou :key:), e escolha na lista com as setas, Enter ou Tab. Se fechar com dois pontos, o emoji entra sozinho.',
      },
      {
        icon: 'headphones',
        title: 'Pessoas em ordem alfabética',
        text: 'Quem está num canal de voz agora aparece em ordem alfabética pelo nome, tanto na lista de canais quanto na chamada. Sem diferença entre letras maiúsculas e acentos.',
      },
      {
        icon: 'monitor',
        title: 'Chamada com amigo do tamanho que você quiser',
        text: 'Na chamada privada, o botão de expandir faz a chamada ocupar a conversa inteira, igual a um canal de voz. Clique de novo para voltar a ver as mensagens.',
      },
      {
        icon: 'message',
        title: 'Status também na chamada privada',
        text: 'Quem está na chamada com um amigo pode definir um status contando o que está rolando, com o mesmo letreiro dos canais de voz.',
      },
      {
        icon: 'eye',
        title: 'Veja quem está na chamada pela lista de conversas',
        text: 'Embaixo de cada conversa com chamada rolando aparecem as pessoas, quem está falando, quem está mutado e o selo Ao Vivo. Passe o mouse no selo para ver a prévia e assistir à transmissão.',
      },
    ],
    improvements: [
      {
        icon: 'shield',
        title: 'Nomes que ferem as regras',
        text: 'Nomes, apelidos, nomes de servidor e emails com termos de ódio ou crimes, como apologia ao nazismo ou à pedofilia, não são mais aceitos. Perfis assim podem ser corrigidos pela moderação.',
      },
      {
        icon: 'wrench',
        title: 'Editar canal de voz mais organizado',
        text: 'A classificação indicativa agora é a primeira opção do canal de voz, e quem pode ver e quem pode falar ganharam uma aba própria, Permissões.',
      },
      {
        icon: 'shield',
        title: 'Confirme seu email',
        text: 'Quem cria a conta com email recebe um link para confirmar o endereço. Enquanto não confirmar, um aviso no topo e a página Minha conta deixam você pedir o link de novo, e assim fica mais fácil recuperar o acesso se esquecer a senha.',
      },
      {
        icon: 'refresh',
        title: 'Suas coisas guardadas com mais segurança',
        text: 'Mensagens, fotos e arquivos agora ganham todo dia uma cópia de segurança extra, guardada em outro lugar e protegida, para que nada se perca mesmo se algo der errado.',
      },
      {
        icon: 'mouse',
        title: 'Toque e segure no celular',
        text: 'No navegador do celular, tocar e segurar numa mensagem, pessoa, canal, servidor ou conversa abre as mesmas opções do clique direito do computador, inclusive no iPhone.',
      },
      {
        icon: 'window',
        title: 'Menus que cabem na tela do celular',
        text: 'No celular os menus sobem de baixo da tela, com botões maiores para o dedo e rolagem quando são longos. As opções que antes ficavam dentro de outro menu ao lado agora abrem logo abaixo.',
      },
      {
        icon: 'eye',
        title: 'Botões que só apareciam com o mouse',
        text: 'No celular ficam sempre à vista os botões que antes só surgiam passando o mouse: mais opções nos quadros da chamada, sair de grupo, editar categoria, reagir na Conversa, favoritar e ouvir sons, tirar música da fila e outros.',
      },
    ],
    fixes: [
      {
        icon: 'monitor',
        title: 'Tela de outro monitor aparece na hora',
        text: 'Ao transmitir um monitor diferente daquele onde o Line está aberto, a imagem já aparece para quem assiste, sem precisar passar o mouse por ela. Telas paradas também continuam visíveis para quem entra para assistir depois.',
      },
      {
        icon: 'mouse',
        title: 'Submenus que não fogem do mouse',
        text: 'Opções como "Convidar para o servidor" no cartão de perfil ficam abertas enquanto você leva o mouse até a lista, mesmo indo na diagonal. Vale para todos os menus com setinha ao lado.',
      },
      {
        icon: 'shield',
        title: 'Atualizar o app tira você da chamada',
        text: 'Enquanto a versão nova baixa, você continua usando o Line e segue na chamada normalmente. Só na hora de instalar você sai da chamada de verdade (microfone, câmera e tela param e todos veem), e quando o Line reabre ele volta para onde você estava.',
      },
      {
        icon: 'refresh',
        title: 'Sem internet, o Line espera por você',
        text: 'Se a sua internet cair enquanto o Line abre, ele fica na tela de carregando tentando reconectar sozinho, sem pedir login de novo. Assim que a conexão volta, você entra direto onde estava.',
      },
    ],
  },
  {
    id: '2026-11-28',
    title: 'Opções da chamada a um clique',
    intro: 'As opções da chamada agora estão onde você clicar.',
    highlights: [
      {
        icon: 'sparkles',
        title: 'Desfoque e planos de fundo na câmera',
        text: 'Clique em "Efeitos" na janela da câmera para desfocar o fundo (leve ou forte) ou trocar por uma imagem: sugestões de escritório e natureza, ou até 6 imagens suas. Tudo acontece no seu computador, e quem está na chamada já vê o resultado.',
      },
      {
        icon: 'eye',
        title: 'Escolha a qualidade e o FPS da sua câmera',
        text: 'Na seta ao lado da câmera, em "Qualidade e FPS", você escolhe de 360p até o máximo que a sua webcam alcança, e a taxa de quadros que ela permite. Se um FPS só existir em uma qualidade menor, o Line avisa.',
      },
      {
        icon: 'sparkles',
        title: 'O Line está de cara nova',
        text: 'Nosso símbolo agora é um gatinho, e o roxo do Line ficou mais intenso. Você vai encontrar o gatinho no ícone do app, na bandeja, nas notificações, no site e nos servidores que ainda não têm foto.',
      },
      {
        icon: 'mouse',
        title: 'Clique direito em qualquer lugar da chamada',
        text: 'Clique com o botão direito em qualquer parte da chamada, até no espaço vazio, para mostrar ou esconder quem está sem vídeo, sua câmera, sua transmissão e as transmissões que você não está assistindo. No quadro de alguém, o clique direito traz as opções daquela pessoa e, logo abaixo, essas mesmas opções da chamada.',
      },
      {
        icon: 'image',
        title: 'Papel de parede no canal de voz',
        text: 'Em Editar canal, a nova aba Personalização deixa você escolher uma imagem de fundo para a chamada, uma cor por cima dela e o quanto essa cor aparece. Todo mundo que entra no canal vê o mesmo fundo.',
      },
      {
        icon: 'volume',
        title: 'Músicas que entram e saem suaves',
        text: 'As músicas do Agente agora começam subindo o volume e terminam sumindo devagar. Com mais músicas na fila, a próxima já vai entrando enquanto a atual acaba, como nos apps de música. Em Configurações do servidor → Agente → Som você liga, desliga e escolhe de 6 a 12 segundos de transição.',
      },
      {
        icon: 'mic',
        title: 'A música abre espaço para quem fala',
        text: 'Quando alguém da chamada começa a falar, a música do Agente abaixa sozinha e volta quando a pessoa termina, para ninguém ser abafado no meio da frase. Dá para desligar na mesma aba Som.',
      },
      {
        icon: 'zap',
        title: 'Otimização do Cliente',
        text: 'Nova opção em Configurações → Aplicativo → Desempenho que deixa o Line o mais leve possível: pausa as animações, tira os efeitos de transição e mostra GIFs e fotos animadas paradas até você passar o mouse. Dá para ligar tudo de uma vez ou escolher item por item.',
      },
      {
        icon: 'wrench',
        title: 'Campo de adicionar amigo mais caprichado',
        text: 'O campo para adicionar amigo agora segue o mesmo visual dos outros campos do Line e ocupa a linha inteira, com o botão Enviar pedido logo ao lado.',
      },
      {
        icon: 'shield',
        title: 'Seu status fica entre amigos',
        text: 'Nas Solicitações de amizade não aparece mais se a pessoa está disponível, ausente ou jogando algo. Só quem já é seu amigo vê o seu status.',
      },
      {
        icon: 'sparkles',
        title: 'Contadores redondinhos',
        text: 'As bolinhas vermelhas com o número de pedidos e menções agora são círculos perfeitos, do mesmo tamanho na altura e na largura.',
      },
    ],
    improvements: [
      {
        icon: 'headphones',
        title: 'Status do canal de voz em letreiro',
        text: 'Quando o status do canal de voz é grande demais para caber, ele passa devagar mostrando a frase inteira, como no visor de um rádio de carro, sempre que muda (por exemplo, quando troca a música) e de tempos em tempos. Passe o mouse para ler o status completo. Com Pausar animações ligado, ele fica parado.',
      },
      {
        icon: 'headphones',
        title: 'Veja quem está no canal de voz antes de entrar',
        text: 'Abrindo um canal de voz fora da chamada, você vê os cartões de quem está lá em tamanho menor e os nomes logo abaixo, com o botão para entrar na chamada. Com bastante gente, aparecem os primeiros nomes e "outras pessoas".',
      },
      {
        icon: 'window',
        title: 'Câmera em tela cheia',
        text: 'Quando alguém estiver com a câmera ligada na chamada, passe o mouse no quadro da pessoa e use o botão de tela cheia para ver só a câmera dela. Se a câmera for desligada, você volta automaticamente para a pessoa em destaque.',
      },
      {
        icon: 'message',
        title: 'Convite para o servidor com cartão',
        text: 'Ao convidar um amigo pelo clique com o botão direito na lista de amigos, ele recebe o cartão do servidor com o botão Juntar-se, sem precisar copiar código. O cartão de convite também ficou de cara nova, com o banner, a foto e a tag do servidor e quantas pessoas estão online.',
      },
      {
        icon: 'eye',
        title: 'Assista a uma transmissão sem entrar antes na chamada',
        text: 'Clique na prévia da tela de alguém, mesmo fora da chamada, e você entra na chamada com a tela da pessoa já aberta. A prévia aparece também no Ativo agora, no Início, e no cartão de perfil de quem está transmitindo, em qualquer lugar do app, até na conversa privada.',
      },
      {
        icon: 'monitor',
        title: 'Vídeo carregando com estilo',
        text: 'Quando alguém liga a câmera ou começa a transmitir a tela, o quadro dessa pessoa mostra uma animação suave enquanto a imagem chega, em vez de ficar parado ou escuro. Assim você sabe que o vídeo já está a caminho.',
      },
      {
        icon: 'monitor',
        title: 'Selo Ao vivo nos canais de voz',
        text: 'Na lista de quem está nos canais de voz, quem está transmitindo a tela ganha um selo vermelho escrito Ao vivo, fácil de ver de relance. Quem está com a câmera ligada aparece com o ícone de câmera cheio. A tag do servidor saiu dessa lista para os nomes caberem melhor, e continua aparecendo no resto do app.',
      },
      {
        icon: 'headphones',
        title: 'Voltar a ouvir traz só o som',
        text: 'Ao clicar em Voltar a ouvir, só o som da chamada volta. Seu microfone continua desligado até você ativar, então ninguém ouve você sem querer.',
      },
      {
        icon: 'mouse',
        title: 'Menu de quem está na chamada mais completo',
        text: 'O volume da transmissão de alguém agora vai até 200%, os cargos da pessoa podem ser mudados ali mesmo e Sair da transmissão aparece em vermelho. Também dá para abrir a tela de alguém em tela cheia direto da grade, sem precisar colocar em destaque antes.',
      },
      {
        icon: 'sparkles',
        title: 'Novidades em páginas',
        text: 'As Novidades agora mostram uma atualização por página e abrem mais rápido. Use os números no canto de cima, à direita, para ver as atualizações anteriores. A área de comentários também ficou mais limpa, só com o que importa para comentar.',
      },
    ],
    fixes: [
      {
        icon: 'sparkles',
        title: 'Nomes em onda voltaram a se mexer',
        text: 'O efeito de onda e o neon piscando do nome exibido voltam a aparecer, mesmo quando o computador está com as animações do sistema reduzidas.',
      },
      {
        icon: 'sparkles',
        title: 'Bandeiras de países de verdade',
        text: 'As bandeiras dos países agora aparecem desenhadas nas mensagens, nas reações e no seletor de emojis, em vez de só as letras do país (como "BR").',
      },
      {
        icon: 'message',
        title: 'Comentários apagados somem das Novidades',
        text: 'Quando um comentário das Novidades é apagado, ele some da lista. O aviso de mensagem excluída só fica quando o comentário tinha uma Conversa com respostas. A caixa de escrever também ganhou um respiro em relação ao título.',
      },
      {
        icon: 'image',
        title: 'Fotos na hora ao passar o mouse',
        text: 'Ao passar o mouse num servidor, a foto de quem está na chamada já aparece certinha, sem mostrar o ícone padrão antes.',
      },
      {
        icon: 'monitor',
        title: 'Janela de Transmitir tela fecha certinho',
        text: 'Ao começar a transmitir, a janela de escolha da tela fecha sozinha assim que a transmissão começa. Se algo der errado, ela continua aberta com o aviso para você escolher outra tela.',
      },
      {
        icon: 'refresh',
        title: 'Câmera e tela sempre chegam, mesmo em chamadas longas',
        text: 'Em chamadas abertas há muito tempo, ligar a câmera ou transmitir a tela às vezes não aparecia para todo mundo, e era preciso sair e voltar. Agora a chamada percebe sozinha quando um vídeo não chegou e se reconecta em segundos, sem você precisar fazer nada.',
      },
      {
        icon: 'volume',
        title: 'Ícone de voz do servidor volta depois de recarregar',
        text: 'Ao recarregar a página durante uma chamada, o servidor às vezes ficava sem o ícone de som, como se você não estivesse conectado. Agora o ícone aparece de novo assim que você volta para a chamada.',
      },
      {
        icon: 'shield',
        title: 'Excluir só quando dá',
        text: 'A opção "Excluir mensagem" agora só aparece nas mensagens que você realmente pode excluir. Nas conversas diretas, cada um exclui só as próprias mensagens.',
      },
      {
        icon: 'eye',
        title: 'Prévia da transmissão na conversa privada',
        text: 'Depois de recarregar o app, a conversa privada com um amigo que está transmitindo voltou a mostrar a prévia da tela dele e onde ele está em voz.',
      },
      {
        icon: 'monitor',
        title: 'Quadro da chamada sem risco na borda',
        text: 'Às vezes aparecia um risco claro na lateral do quadro de quem está com a câmera ligada. Agora o quadro fica limpinho.',
      },
      {
        icon: 'sparkles',
        title: 'Fotos dos amigos em comum redondinhas',
        text: 'No cartão de perfil, as fotos dos amigos em comum voltaram a ser círculos perfeitos.',
      },
    ],
  },
  {
    id: '2026-11-27',
    title: 'Apertar para falar em qualquer lugar',
    intro: 'Agora dá para falar segurando a tecla sem precisar voltar para o Line.',
    highlights: [
      {
        icon: 'mic',
        title: 'Apertar para falar dentro do jogo',
        text: 'No app para Windows, a tecla do Apertar para falar funciona mesmo com o Line em segundo plano: no meio do jogo, no navegador ou em qualquer outro app. A tecla continua funcionando normalmente onde você estiver.',
      },
    ],
  },
  {
    id: '2026-11-26',
    title: 'Classificação indicativa',
    intro: 'Agora cada servidor e cada canal pode dizer para qual idade é indicado, do jeitinho que você já conhece da TV e do cinema.',
    highlights: [
      {
        icon: 'headphones',
        title: 'Aviso também nos canais de voz',
        text: 'Canais de voz com classificação agora mostram o aviso antes da chamada. Em um aparelho novo, entrar na chamada não fica mais sem resposta: é só confirmar no aviso e você já entra.',
      },
      {
        icon: 'shield',
        title: 'Escolha a classificação do seu servidor',
        text: 'Ao criar um servidor você escolhe entre Livre, 10, 12, 14, 16 e 18 anos, com uma explicação de cada uma. Dá para mudar depois nas configurações do servidor.',
      },
      {
        icon: 'eye',
        title: 'Explorar mais seguro',
        text: 'Os servidores em Explorar mostram o selo da classificação, e os que ainda não têm uma não aparecem. Donos de servidores públicos sem classificação recebem um aviso nas configurações do servidor. Cada pessoa só vê os servidores indicados para a idade informada em Minha conta, e os de conteúdo sensível só aparecem para quem tem 18 anos ou mais.',
      },
    ],
    improvements: [
      {
        icon: 'image',
        title: 'Censura de mídias pode ser desligada',
        text: 'Nas configurações do servidor, a censura de mídias ganhou a opção Nenhuma, que desliga a marcação automática de conteúdo sensível. Quem envia continua podendo marcar o anexo como Spoiler ou conteúdo sensível.',
      },
      {
        icon: 'message',
        title: 'Classificação por canal',
        text: 'Canais de texto e de voz também podem ter a própria classificação, ou seguir a do servidor. Os canais que já eram de conteúdo sensível continuam iguais.',
      },
      {
        icon: 'eye',
        title: 'Aviso antes de entrar em canais classificados',
        text: 'Quem não informou a data de nascimento ou não tem a idade mínima de um canal classificado vê só um aviso, sem as mensagens. Nos canais de conteúdo sensível, o aviso também aparece na primeira vez para quem tem 18 anos ou mais.',
      },
      {
        icon: 'mic',
        title: 'Supressão de ruído Leve como padrão',
        text: 'Quem ainda não escolheu um nível agora começa no Leve, que liga mais rápido e roda bem em qualquer aparelho. Se você já tinha escolhido, nada muda; dá para trocar quando quiser em Configurações → Voz e vídeo.',
      },
      {
        icon: 'volume',
        title: 'Line no mixer de volume',
        text: 'No mixer de volume do Windows, o som das chamadas agora aparece como Line, com o nosso ícone, e não mais com um nome genérico. Fica mais fácil achar e ajustar o volume do Line sem mexer nos outros apps.',
      },
      {
        icon: 'sparkles',
        title: 'Tag do servidor com até 5 letras',
        text: 'A tag do servidor agora pode ter até 5 letras ou números, dando mais espaço para o nome que representa a sua comunidade.',
      },
      {
        icon: 'monitor',
        title: 'Novo selo de compartilhamento de tela',
        text: 'Quem está compartilhando a tela num canal de voz agora aparece com um ícone de transmissão no fundo vermelho, mais discreto que o antigo selo AO VIVO. Passe o mouse em cima para ver a prévia, como antes.',
      },
    ],
    fixes: [
      {
        icon: 'headphones',
        title: 'Voltar a ouvir sem abrir o microfone',
        text: 'Se o seu microfone estava mutado antes de ensurdecer, ele continua mutado quando você volta a ouvir. Ativar o microfone enquanto ensurdecido continua trazendo o som de volta junto.',
      },
    ],
  },
  {
    id: '2026-11-20',
    title: 'Voz mais limpa e chamadas do seu jeito',
    intro: 'Esta atualização deixa suas chamadas mais claras, mais leves e muito mais fáceis de ajustar. Também chegou esta página, para você acompanhar tudo o que muda no Line.',
    highlights: [
      {
        icon: 'mic',
        title: 'Supressão de ruído em três níveis',
        text: 'Escolha entre Máximo, Equilibrado e Leve e deixe barulho de teclado, ventilador e rua de fora da conversa. Fica em Configurações → Voz e vídeo.',
      },
      {
        icon: 'headphones',
        title: 'Teste do microfone com retorno',
        text: 'Escute a sua própria voz antes de entrar na chamada e confira como os outros vão te ouvir.',
      },
      {
        icon: 'monitor',
        title: 'Transmissão de tela mais estável',
        text: 'Quando a internet aperta, a imagem agora se ajusta em vez de travar, e quem assiste de longe ganha mais folga para a imagem chegar inteira. Com várias pessoas assistindo, a qualidade se equilibra entre todas.',
      },
      {
        icon: 'eye',
        title: 'Veja a qualidade real da transmissão',
        text: 'Passe o mouse na tela transmitida e clique no ícone de sinal para ver a resolução, a fluidez e a estabilidade da conexão de verdade. O botão Copiar diagnóstico ajuda a gente a investigar quando a imagem não fica boa. Quem assiste agora também vê como está o envio de quem transmite.',
      },
      {
        icon: 'sparkles',
        title: 'Convites viram um cartão no chat',
        text: 'Links de convite agora aparecem com a capa, a foto, quantas pessoas estão online e desde quando o servidor existe. Clique em Juntar-se e o servidor abre na hora; se você já participa, o botão leva direto para ele. Abrir um link de convite mostra uma tela com o servidor, ou avisa quando o convite não vale mais.',
      },
      {
        icon: 'sparkles',
        title: 'Página de Novidades',
        text: 'Um lugar para ver o que há de novo, reagir e conversar. Os comentários funcionam como o chat dos servidores, com respostas, reações e Conversas.',
      },
    ],
    improvements: [
      {
        icon: 'message',
        title: 'Comentários das Novidades mais fáceis de usar',
        text: 'A caixa para comentar agora fica no topo, seus comentários aparecem sempre primeiro e os demais chegam do mais novo ao mais antigo, de 20 em 20. A página também não desce mais sozinha até o fim ao abrir.',
      },
      {
        icon: 'monitor',
        title: 'Imagem firme nas trocas de tela',
        text: 'Trocar de janela ou abrir o menu de um jogo durante a transmissão não deixa mais a imagem em blocos nem muda o tamanho dela no meio do caminho.',
      },
      {
        icon: 'zap',
        title: 'Transmissão a 60 fps de verdade',
        text: 'Ao transmitir em 60 fps, a imagem agora chega muito mais perto dos 60 quadros por segundo para quem assiste, mesmo com o jogo rodando acima disso. Em 720p e 1080p a imagem também ganhou mais espaço para ficar nítida nas cenas com muito movimento.',
      },
      {
        icon: 'volume',
        title: 'Sons novos em todo o app',
        text: 'Mensagens, menções, entrar e sair da voz, mutar, ligações e transmissões ganharam sons novos, mais suaves e combinando entre si. Cada situação tem o seu som, então dá para saber o que aconteceu sem olhar a tela.',
      },
      {
        icon: 'headphones',
        title: 'Ligações no privado tocam de verdade',
        text: 'Quando alguém te liga no privado, o Line toca até você atender ou recusar. Quem liga ouve o som de chamando e vê o cartão da outra pessoa pulsando na chamada até ela entrar.',
      },
      {
        icon: 'message',
        title: 'Perfil ao lado das conversas diretas',
        text: 'Nas conversas diretas, o cartão da pessoa fica à direita, com "Ver perfil completo" e uma busca só dentro da conversa. Em grupos aparecem os participantes, e no topo você liga, liga com câmera, vê as fixadas ou adiciona pessoas para formar um grupo novo.',
      },
      {
        icon: 'sparkles',
        title: 'Mais opções ao clicar com o botão direito em um amigo',
        text: 'Fixe até 5 conversas ou grupos no topo, marcados com um alfinete, separe suas favoritas, feche as que não usa, dê um apelido que só você vê, adicione uma nota, convide para um servidor, silencie ou copie os IDs, tudo direto da lista.',
      },
      {
        icon: 'mic',
        title: 'Voz mais firme em internet instável',
        text: 'A sua voz chega inteira mesmo quando a conexão perde um pedacinho, sem picotar.',
      },
      {
        icon: 'shield',
        title: 'Chamadas em redes mais fechadas',
        text: 'Ficou mais fácil entrar em chamadas em redes de empresa, faculdade e outras que bloqueiam conexões.',
      },
      {
        icon: 'mouse',
        title: 'A chamada do seu jeito',
        text: 'Clique com o botão direito na chamada para mostrar ou esconder participantes sem vídeo, a sua câmera e a sua própria transmissão.',
      },
      {
        icon: 'monitor',
        title: 'Transmissões organizadas',
        text: 'As telas que você não está assistindo ficam fora da grade, sem ocupar espaço, e voltam com um clique.',
      },
      {
        icon: 'eye',
        title: 'Saiba quem está assistindo',
        text: 'Um indicador no canto da transmissão mostra quem está acompanhando a sua tela.',
      },
      {
        icon: 'pause',
        title: 'Transmissão pausada com aviso',
        text: 'Quando uma transmissão pausa, quem assiste vê um aviso claro em vez de uma imagem congelada.',
      },
      {
        icon: 'image',
        title: 'Sua foto do servidor na chamada',
        text: 'Na chamada e na lista do canal de voz aparece a foto que cada pessoa usa naquele servidor.',
      },
      {
        icon: 'volume',
        title: 'Seus outros apps no volume certo',
        text: 'No Windows, entrar numa chamada não abaixa mais o som da música, do jogo ou do vídeo que você está curtindo.',
      },
      {
        icon: 'window',
        title: 'Volta de onde parou',
        text: 'Ao abrir o app você começa no Início com a janela maximizada. Ao recarregar ou atualizar, volta para a mesma conversa.',
      },
      {
        icon: 'zap',
        title: 'Atalho para o canal de voz',
        text: 'Clicar num canal de voz em Ativo agora leva você direto para o servidor e o canal.',
      },
      {
        icon: 'clock',
        title: 'Horários mais naturais',
        text: 'Mensagens de hoje mostram só a hora, as de ontem mostram "Ontem às" e as mais antigas, a data completa.',
      },
    ],
    fixes: [
      {
        icon: 'image',
        title: 'Fotos de perfil não somem mais',
        text: 'A foto e a capa que você escolhe para um servidor agora ficam guardadas de vez. Se a sua sumiu nos últimos dias, é só escolher de novo que ela fica.',
      },
      {
        icon: 'mouse',
        title: 'Organizar categorias',
        text: 'Arrastar uma categoria para cima ou para baixo agora funciona de primeira: a linha mostra onde ela vai cair, em qualquer ponto da lista.',
      },
      {
        icon: 'refresh',
        title: 'Transmissão estável',
        text: 'Sair e voltar a assistir não quebra mais a imagem, e depois de recarregar a tela que você assistia volta sozinha.',
      },
      {
        icon: 'shield',
        title: 'Atualizações sem travar',
        text: 'O app não fica mais travado depois de uma atualização.',
      },
      {
        icon: 'image',
        title: 'Fundo da chamada no lugar',
        text: 'A imagem de fundo da chamada não some mais.',
      },
      {
        icon: 'wrench',
        title: 'Pequenos ajustes',
        text: 'O menu de imagem do perfil fecha ao escolher Alterar avatar ou Mudar faixa, e a barra de ações não cobre mais o texto das mensagens.',
      },
    ],
  },
];

const SEEN_KEY = 'line.novidades.vista';

/** A nota mais nova ainda não foi aberta neste aparelho? (bolinha "Novo" na barra lateral) */
export function hasUnseenPatchNote(): boolean {
  const latest = PATCH_NOTES[0]?.id;
  if (!latest) return false;
  try {
    return localStorage.getItem(SEEN_KEY) !== latest;
  } catch {
    return false;
  }
}

export function markPatchNotesSeen() {
  const latest = PATCH_NOTES[0]?.id;
  if (!latest) return;
  try {
    localStorage.setItem(SEEN_KEY, latest);
  } catch {
    /* sem armazenamento: a bolinha volta na próxima vez */
  }
}
