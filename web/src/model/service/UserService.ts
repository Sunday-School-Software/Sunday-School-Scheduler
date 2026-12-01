import { ServerFacade } from "../../network/ServerFacade.ts";
import type { Caller } from "../Caller.ts";
import type { Person } from "../Person.ts";

export class UserService {
  private serverFacade = new ServerFacade();

  public async getCaller(token: string): Promise<Caller> {
    return this.serverFacade.getCaller(token);
  }

  // Everyone, sorted by name, for the leader's picker. Leaders and admins only.
  public async listPeople(token: string): Promise<Person[]> {
    return this.serverFacade.listPeople(token);
  }

  // Adds a teacher who has no account, with an email or without one. Leaders
  // and admins only.
  public async createPerson(token: string, name: string, email?: string): Promise<Person> {
    return this.serverFacade.createPerson(token, name, email);
  }
}
