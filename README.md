# dunahub-ws

Servidor WebSocket para coordenação em tempo real de múltiplos atendentes compartilhando um único número WhatsApp por conta.

## Como funciona

Cada **conta** (`accountId`) tem sua própria sala isolada. Todos os atendentes de uma conta entram na mesma sala e recebem os eventos uns dos outros — mensagens, indicadores de digitação e mudanças de status.

```
Account A → sala "acc_123"  [agente1, agente2, agente3]
Account B → sala "acc_456"  [agente4]
```

## Requisitos

- Node.js 18+

## Instalação

```bash
cd dunahub-ws
npm install
```

## Execução

```bash
# Produção
npm start

# Desenvolvimento (hot reload nativo do Node 18+)
npm run dev
```

O servidor sobe na porta `3001` por padrão.

## Variáveis de ambiente

| Variável          | Padrão | Descrição                                              |
|-------------------|--------|--------------------------------------------------------|
| `PORT`            | `3001` | Porta do servidor                                      |
| `ALLOWED_ORIGINS` | `*`    | Origens CORS permitidas, separadas por vírgula         |

Exemplo:
```bash
PORT=3001 ALLOWED_ORIGINS=https://app.dunahub.com npm start
```

## Eventos

### Cliente → Servidor

#### `join_room`
Entra na sala da conta. Deve ser o primeiro evento enviado.

```json
{
  "accountId": "acc_123",
  "agentId":   "user_456",
  "agentName": "Daniel"
}
```

#### `message`
Registra uma mensagem enviada a um contato.

```json
{
  "accountId":    "acc_123",
  "agentId":      "user_456",
  "agentName":    "Daniel",
  "contactPhone": "5511999990000",
  "text":         "Olá, como posso ajudar?",
  "timestamp":    "2025-04-06T14:00:00.000Z"
}
```

#### `typing`
Indica que um atendente está ou parou de digitar para um contato.

```json
{
  "accountId":    "acc_123",
  "agentId":      "user_456",
  "agentName":    "Daniel",
  "contactPhone": "5511999990000",
  "isTyping":     true
}
```

#### `agent_status`
Atualiza o status de presença do atendente. Valores: `online`, `away`, `offline`.

```json
{
  "accountId": "acc_123",
  "agentId":   "user_456",
  "agentName": "Daniel",
  "status":    "away"
}
```

---

### Servidor → Cliente

| Evento         | Quando é emitido                                      |
|----------------|-------------------------------------------------------|
| `room_joined`  | Confirmação após `join_room`, com lista de atendentes |
| `agent_joined` | Outro atendente entrou na sala                        |
| `agent_left`   | Outro atendente desconectou                           |
| `message`      | Nova mensagem na sala (broadcast para todos)          |
| `typing`       | Indicador de digitação (broadcast para os outros)     |
| `agent_status` | Mudança de status (broadcast para todos)              |
| `error`        | Erro de validação                                     |

## Health check

```
GET /health
```

Retorna contagem de salas e atendentes conectados.

## Deploy na Railway / Render / Fly.io

1. Aponte o serviço para este diretório (`dunahub-ws/`)
2. Comando de start: `npm start`
3. Defina `PORT` e `ALLOWED_ORIGINS` nas variáveis de ambiente da plataforma
4. Exponha a porta configurada publicamente

### Conectar do frontend (Next.js)

```ts
import { io } from 'socket.io-client';

const socket = io(process.env.NEXT_PUBLIC_WS_URL!);

socket.emit('join_room', {
  accountId: session.accountId,
  agentId:   session.userId,
  agentName: session.name,
});

socket.on('message', (data) => {
  console.log(`${data.agentName}: ${data.text}`);
});
```
