import { AppError, mcpError, requireString } from "@guanwo/shared";
import { tools, versions } from "@guanwo/protocol";
import type { CharacterService } from "../characters/service.js";
import type { InstanceService } from "../instances/service.js";
import type { StateEngineService } from "../state-engine/service.js";
import type { SaveService } from "../saves/service.js";
export class McpAdapter {
  constructor(
    private characters: CharacterService,
    private instances: InstanceService,
    private engine: StateEngineService,
    private saves: SaveService,
  ) {}
  handle(userId: string, request: any, requestId: string) {
    if (request?.jsonrpc !== "2.0" || typeof request.method !== "string")
      return {
        jsonrpc: "2.0",
        id: request?.id ?? null,
        error: { code: -32600, message: "无效 JSON-RPC 请求" },
      };
    if (request.method === "notifications/initialized") return null;
    const response = (result: unknown) => ({
      jsonrpc: "2.0",
      id: request.id ?? null,
      result,
    });
    try {
      switch (request.method) {
        case "initialize":
          return response({
            protocolVersion: "2025-03-26",
            capabilities: { tools: {} },
            serverInfo: { name: "guanwo-api", version: "0.1.0" },
            instructions:
              "使用工具读取角色和提交标准事件；恢复存档需要用户确认。",
            ...versions,
          });
        case "ping":
          return response({});
        case "tools/list":
          return response({ tools });
        case "tools/call": {
          const name = request.params?.name,
            args = request.params?.arguments ?? {};
          let value: unknown;
          switch (name) {
            case "list_characters":
              value = this.characters.list(userId);
              break;
            case "load_character":
              value = this.characters.get(
                userId,
                requireString(args.characterId, "角色 ID"),
              );
              break;
            case "load_user_state":
              value = this.instances.get(
                userId,
                requireString(args.characterId, "角色 ID"),
              );
              break;
            case "record_event":
              value = this.engine.record(userId, args);
              break;
            case "list_save_slots":
              value = this.saves.list(
                userId,
                requireString(args.characterId, "角色 ID"),
              );
              break;
            case "create_save_slot":
              value = this.saves.create(
                userId,
                requireString(args.characterId, "角色 ID"),
                args.name,
              );
              break;
            case "restore_save_slot":
              value = this.saves.restore(
                userId,
                requireString(args.characterId, "角色 ID"),
                requireString(args.saveId, "存档 ID"),
                args.confirm,
              );
              break;
            default:
              return {
                jsonrpc: "2.0",
                id: request.id ?? null,
                error: { code: -32602, message: "未知工具" },
              };
          }
          return response({
            content: [{ type: "text", text: JSON.stringify(value) }],
            structuredContent: value,
          });
        }
        default:
          return {
            jsonrpc: "2.0",
            id: request.id ?? null,
            error: { code: -32601, message: "未知方法" },
          };
      }
    } catch (e) {
      if (e instanceof AppError) return response(mcpError(e, requestId));
      throw e;
    }
  }
}
