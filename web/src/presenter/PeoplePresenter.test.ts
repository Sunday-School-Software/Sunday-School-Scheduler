import { beforeEach, describe, it } from "@jest/globals";
import { anything, deepEqual, instance, mock, spy, verify, when } from "@typestrong/ts-mockito";
import { GENERIC_ERROR_MESSAGE, UnauthorizedError } from "../model/errors.ts";
import type { Person } from "../model/Person.ts";
import { UserService } from "../model/service/UserService.ts";
import { PeoplePresenter, type PeopleView } from "./PeoplePresenter.ts";

describe("PeoplePresenter", () => {
  let mockView: PeopleView;
  let mockUserService: UserService;
  let presenter: PeoplePresenter;

  const people: Person[] = [
    { personId: "p3", name: "Leader C", role: "leader" },
    { personId: "p2", name: "Teacher B", role: "teacher" },
  ];

  beforeEach(() => {
    mockView = mock<PeopleView>();
    mockUserService = mock<UserService>();

    const presenterSpy = spy(new PeoplePresenter(instance(mockView)));
    when(presenterSpy.userService).thenReturn(instance(mockUserService));
    presenter = instance(presenterSpy);
  });

  it("shows that it's loading, then hands the view everyone", async () => {
    when(mockUserService.listPeople("token-123")).thenResolve(people);

    await presenter.loadPeople("token-123");

    verify(mockView.setIsLoading(true)).calledBefore(mockUserService.listPeople(anything()));
    verify(mockView.setPeople(deepEqual(people))).calledBefore(mockView.setIsLoading(false));
    verify(mockView.displayErrorMessage(anything())).never();
  });

  it("reloads without the loading message", async () => {
    when(mockUserService.listPeople("token-123")).thenResolve(people);

    await presenter.reloadPeople("token-123");

    verify(mockView.setPeople(deepEqual(people))).once();
    verify(mockView.setIsLoading(anything())).never();
  });

  it("shows only the newest list when an older request answers last", async () => {
    let answerFirst: (people: Person[]) => void = () => {};
    when(mockUserService.listPeople(anything()))
      .thenReturn(new Promise((resolve) => (answerFirst = resolve)))
      .thenResolve(people);

    const first = presenter.loadPeople("token-123");
    await presenter.reloadPeople("token-123");
    answerFirst([]);
    await first;

    verify(mockView.setPeople(anything())).once();
    verify(mockView.setPeople(deepEqual(people))).once();
    verify(mockView.setIsLoading(false)).once();
  });

  it("shows the generic message when the list fails", async () => {
    when(mockUserService.listPeople(anything())).thenReject(new Error("internal detail"));

    await presenter.loadPeople("token-123");

    verify(mockView.displayErrorMessage(GENERIC_ERROR_MESSAGE)).once();
    verify(mockView.setPeople(anything())).never();
    verify(mockView.setIsLoading(false)).once();
  });

  it("returns to the login screen when the API rejects the token", async () => {
    when(mockUserService.listPeople(anything())).thenReject(new UnauthorizedError());

    await presenter.loadPeople("token-123");

    verify(mockView.clearSession()).calledBefore(mockView.navigateToLogin());
    verify(mockView.displayErrorMessage(anything())).never();
  });
});
