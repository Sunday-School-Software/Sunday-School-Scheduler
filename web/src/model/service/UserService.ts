import { ServerFacade } from "../../network/ServerFacade.ts";
import type { Caller } from "../Caller.ts";

export class UserService {
  private serverFacade = new ServerFacade();

  public async getCaller(token: string): Promise<Caller> {
    return this.serverFacade.getCaller(token);
  }
}
