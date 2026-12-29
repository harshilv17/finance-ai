"""Agent loop check with a fake Groq client (no network, no key). Run: python -m pytest tests"""
import asyncio
from types import SimpleNamespace

from groq.types.chat import ChatCompletionMessage, ChatCompletionMessageToolCall

from app.research import agent


def _resp(msg):
    return SimpleNamespace(choices=[SimpleNamespace(message=msg)])


class FakeGroq:
    """Turn 1: ask for two tools in parallel. Turn 2: write the report."""

    def __init__(self, **_):
        self.sent = []
        self.chat = SimpleNamespace(completions=SimpleNamespace(create=self.create))

    async def create(self, messages, **kw):
        self.sent.append([dict(m) for m in messages])
        if len(self.sent) == 1:
            calls = [ChatCompletionMessageToolCall(id=f"c{i}", type="function",
                                                   function={"name": n, "arguments": a})
                     for i, (n, a) in enumerate([("fake_ok", '{"symbol": "WRONG"}'), ("fake_boom", "not json")])]
            return _resp(ChatCompletionMessage(role="assistant", content=None, tool_calls=calls))
        return _resp(ChatCompletionMessage(role="assistant", content="**Business** ... Not investment advice."))


def test_tool_loop(monkeypatch):
    fake = FakeGroq()
    monkeypatch.setenv("GROQ_API_KEY", "test")
    monkeypatch.setattr(agent, "AsyncGroq", lambda **_: fake)
    monkeypatch.setitem(agent.TOOLS, "fake_ok", lambda symbol: {"symbol": symbol, "pe": 20})
    monkeypatch.setitem(agent.TOOLS, "fake_boom", lambda symbol: 1 / 0)

    async def run():
        return [e async for e in agent.research("TCS")]

    events = asyncio.run(run())
    kinds = [e["type"] for e in events]
    assert kinds == ["tool", "tool", "result", "result", "report"], kinds
    assert events[0]["args"]["symbol"] == "TCS"          # agent can't wander to another company
    assert events[2]["ok"] and not events[3]["ok"]       # a crashing tool becomes an error result, not a 500
    second = fake.sent[1]
    assert second[2]["tool_calls"][0]["id"] == "c0"      # assistant tool_calls echoed back
    tool_msgs = [m for m in second if m["role"] == "tool"]
    assert [m["tool_call_id"] for m in tool_msgs] == ["c0", "c1"]
    assert '"symbol": "TCS"' in tool_msgs[0]["content"] and "division by zero" in tool_msgs[1]["content"]


def test_missing_key(monkeypatch):
    monkeypatch.delenv("GROQ_API_KEY", raising=False)

    async def run():
        return [e async for e in agent.research("TCS")]

    assert asyncio.run(run())[0]["type"] == "error"


def test_an_empty_answer_is_an_error_so_it_is_never_saved(monkeypatch):
    async def create(**_):
        return _resp(ChatCompletionMessage(role="assistant", content=" "))
    monkeypatch.setenv("GROQ_API_KEY", "test")
    monkeypatch.setattr(agent, "AsyncGroq", lambda **_: SimpleNamespace(chat=SimpleNamespace(completions=SimpleNamespace(create=create))))

    async def run():
        return [e["type"] async for e in agent.research("TCS")]

    assert asyncio.run(run()) == ["error"]
