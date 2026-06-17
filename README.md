# Song Recommender with Memory — LangGraph

Chatbot de recomendação musical com **memória persistente multi-camada**, construído com LangGraph, OpenRouter e PostgreSQL. O agente lembra de preferências do usuário entre sessões, resume conversas longas automaticamente e extrai dados estruturados da conversa para personalizar as recomendações.

## Visão Geral

O projeto demonstra padrões de produção para agentes conversacionais com estado:

- **Memória de curto prazo**: histórico da conversa persistido via checkpointer PostgreSQL (LangGraph)
- **Memória de longo prazo**: preferências estruturadas do usuário armazenadas em SQLite (knex + better-sqlite3)
- **Sumarização automática**: quando a conversa atinge um limite configurável de mensagens, um nó dedicado resume o histórico e compacta o estado
- **Extração estruturada**: o nó de chat detecta novas preferências declaradas pelo usuário e as persiste automaticamente
- **Interface dupla**: CLI interativa e frontend web servido localmente com suporte ao LangGraph Studio

## Arquitetura

### Grafo LangGraph

```
START
  │
  ▼
[chat] ──── extraiu preferências? ──► [savePreferences] ──── precisa sumarizar? ──► [summarize] ──► END
  │                                                                 │
  │                                                                 └── não ──► END
  │
  └── precisa sumarizar? ──► [summarize] ──► END
  │
  └── não ──► END
```

### Nós

| Nó | Arquivo | Responsabilidade |
|----|---------|-----------------|
| `chat` | `graph/nodes/chatNode.ts` | Gera resposta via LLM, extrai preferências da mensagem, decide se precisa sumarizar |
| `savePreferences` | `graph/nodes/savePreferencesNode.ts` | Persiste as preferências extraídas no SQLite via merge incremental |
| `summarize` | `graph/nodes/summarizationNode.ts` | Resume o histórico da conversa, remove mensagens antigas do estado, persiste o sumário |

### Roteamento condicional

```typescript
// Após chat
state.extractedPreferences → 'savePreferences'
state.needsSummarization   → 'summarize'
else                       → END

// Após savePreferences
state.needsSummarization   → 'summarize'
else                       → END
```

### Estado do grafo

```typescript
{
  messages: BaseMessage[]          // histórico gerenciado pelo checkpointer
  userContext?: string             // contexto carregado na inicialização
  extractedPreferences?: object    // preferências extraídas (limpo após salvar)
  needsSummarization?: boolean     // flag para acionar sumarização
  conversationSummary?: object     // último sumário produzido
  userId?: string                  // identificador do usuário
}
```

## Memória em duas camadas

### Camada 1 — Checkpointer PostgreSQL (LangGraph)

Gerenciado automaticamente pelo LangGraph via `PostgresSaver`. Persiste o estado completo do grafo (incluindo `messages`) por `thread_id`. Permite retomar conversas exatamente de onde pararam.

```typescript
graph.compile({
  checkpointer: memoryService.checkpointer,
  store: memoryService.store,
})
```

### Camada 2 — Preferências SQLite (knex)

Tabela `user_preferences` com dados estruturados extraídos da conversa:

| Campo | Tipo | Descrição |
|-------|------|-----------|
| `user_id` | string | Identificador único |
| `name` | string | Nome do usuário |
| `age` | integer | Idade |
| `favorite_genres` | JSON | Lista de gêneros favoritos |
| `favorite_bands` | JSON | Lista de bandas/artistas favoritos |
| `key_preferences` | text | Sumário textual das preferências |
| `important_context` | text | Contexto adicional (humor, situação de escuta) |

O merge é incremental: novos dados são combinados com os existentes sem sobrescrever informações anteriores.

## Sumarização automática

Quando `messages.length >= config.maxMessagesToSummarize` (padrão: 6), o nó `summarize`:

1. Envia o histórico completo para o LLM em formato estruturado
2. Extrai: nome, idade, gêneros, bandas, sumário de preferências
3. Persiste no SQLite via `preferencesService.storeSummary()`
4. Remove todas as mensagens exceto as 2 últimas do estado
5. Armazena o objeto `ConversationSummary` em `state.conversationSummary`

Isso mantém o contexto do grafo compacto sem perder informações importantes sobre o usuário.

## Estrutura do projeto

```
.
├── docker-compose.yml              # PostgreSQL local
├── langgraph.json                  # Configuração do LangGraph Studio
├── preferences.db                  # SQLite local (criado automaticamente)
├── public/
│   └── index.html                  # Frontend web
├── src/
│   ├── config.ts                   # Configuração central (modelos, DB, limites)
│   ├── index.ts                    # CLI interativa
│   ├── server.ts                   # Servidor HTTP para o frontend
│   ├── graph/
│   │   ├── graph.ts                # Definição do StateGraph e tipos
│   │   ├── factory.ts              # Fábrica que instancia serviços e compila o grafo
│   │   └── nodes/
│   │       ├── chatNode.ts         # Nó principal de conversa
│   │       ├── savePreferencesNode.ts
│   │       ├── summarizationNode.ts
│   │       └── edgeConditions.ts   # Funções de roteamento condicional
│   ├── prompts/
│   │   └── v1/
│   │       ├── chatResponse.ts     # Schema Zod + prompts do chat
│   │       └── summarization.ts    # Schema Zod + prompts de sumarização
│   └── services/
│       ├── memoryService.ts        # Inicializa PostgresSaver + PostgresStore
│       ├── openrouterService.ts    # Cliente OpenRouter com suporte a structured outputs
│       └── preferencesService.ts  # CRUD de preferências via SQLite/knex
└── tests/
    └── chat.e2e.test.ts            # Testes de integração end-to-end
```

## Pré-requisitos

- Node.js >= 24.10.0
- Docker (para PostgreSQL)
- Conta no [OpenRouter](https://openrouter.ai)
- Conta no [LangSmith](https://smith.langchain.com) (opcional, para tracing)

## Setup

### 1. Instalar dependências

```bash
npm install
```

### 2. Configurar variáveis de ambiente

```bash
cp .env.example .env
```

Edite o `.env`:

```env
# Obrigatório — chave da API do OpenRouter
OPENROUTER_API_KEY=sk-or-v1-...

# Opcional — identificação nas requisições ao OpenRouter
OPENROUTER_HTTP_REFERER=http://localhost:3000
OPENROUTER_X_TITLE=Song-Recommender

# Opcional — tracing com LangSmith
LANGSMITH_API_KEY=lsv2_...
LANGCHAIN_TRACING_V2=true
LANGCHAIN_PROJECT=04-song-highlights
```

### 3. Subir o PostgreSQL

```bash
npm run docker:up
```

O banco será criado em `localhost:5432` com as credenciais definidas no `docker-compose.yml`. As tabelas do LangGraph são criadas automaticamente na primeira execução.

## Como executar

### CLI interativa

```bash
# Sessão anônima
node --experimental-strip-types --env-file .env src/index.ts

# Sessão com usuário fixo (memória persistente entre execuções)
npm run chat:leandro
npm run chat:ana
```

O CLI inicia uma conversa com saudação personalizada se já houver preferências salvas para o usuário.

### Web + LangGraph Studio

```bash
# Terminal 1 — frontend
npm run web

# Terminal 2 — LangGraph API (Studio)
npm run langgraph:serve
```

- Frontend: `http://localhost:3001`
- LangGraph Studio: `http://localhost:2024`

### Testes

```bash
npm test
npm run test:watch
```

## Configurações relevantes (`src/config.ts`)

| Parâmetro | Padrão | Descrição |
|-----------|--------|-----------|
| `models` | `['nex-agi/nex-n2-pro:free']` | Lista de modelos do OpenRouter (fallback em ordem) |
| `temperature` | `0.7` | Temperatura do LLM |
| `maxMessagesToSummarize` | `6` | Mensagens na conversa para acionar sumarização |
| `memory.dbUri` | `postgresql://...` | Connection string do PostgreSQL |

## Fluxo de uma conversa

```
Usuário: "Oi! Sou o Lucas e amo jazz e bossa nova."

1. chatNode
   - Carrega preferências existentes do SQLite
   - Envia histórico + mensagem para o LLM (structured output)
   - LLM retorna: { message, preferences: { name: "Lucas", favoriteGenres: ["jazz", "bossa nova"] }, shouldSavePreferences: true }
   - Seta extractedPreferences no estado

2. savePreferencesNode
   - Faz merge no SQLite: adiciona "Lucas", ["jazz", "bossa nova"]
   - Limpa extractedPreferences do estado

3. (se messages.length >= 6) summarizationNode
   - Resume conversa em ConversationSummary
   - Remove mensagens antigas do estado
   - Persiste sumário

Próxima sessão com --user lucas:
   - chatNode carrega preferências do SQLite
   - Inicia conversa reconhecendo Lucas e seus gostos
```

## Dependências principais

| Pacote | Versão | Uso |
|--------|--------|-----|
| `@langchain/langgraph` | ^1.4.1 | Motor do grafo de estados |
| `@langchain/langgraph-checkpoint-postgres` | ^1.0.0 | Checkpointer + Store PostgreSQL |
| `@langchain/core` | ^1.1.22 | Tipos e mensagens LangChain |
| `langchain` | ^1.2.21 | Utilitários LangChain |
| `@openrouter/sdk` | ^0.8.0 | Cliente OpenRouter |
| `knex` + `better-sqlite3` | ^3.1.0 / ^11.10.0 | SQLite para preferências |
| `zod` | (via langgraph) | Validação de schemas estruturados |

## Licença

MIT
