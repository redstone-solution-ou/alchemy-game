"""Tests of the command that tests a model through an API of the OpenAI chat format, with a fake server."""
import json
import threading
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

import pytest
from alchemy_agent import AlchemyAgent, AlchemyAgentSession
from conftest import item

from alchemy_game import __main__ as command, benchmark, openai_api


class AgentApi(BaseHTTPRequestHandler):
    """A fake chat-completions API: the agent of the tests plays each conversation again, and answers the last
    message. `status` other than 200 gives this HTTP error."""

    status, calls = 200, []

    def do_POST(self):
        body = json.loads(self.rfile.read(int(self.headers["Content-Length"])))
        type(self).calls.append({"path": self.path, "authorization": self.headers.get("Authorization"), "body": body})
        if self.status != 200:
            self.send_error(self.status, "refused")
            return
        session = AlchemyAgentSession()
        texts = [session.send(m["content"]).text for m in body["messages"] if m["role"] == "user"]
        answer = {"choices": [{"message": {"role": "assistant", "content": texts[-1]}}], "usage": {"output_tokens": 1}}
        data = json.dumps(answer).encode()
        self.send_response(200)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(data)))
        self.end_headers()
        self.wfile.write(data)

    def log_message(self, *args):
        pass


@pytest.fixture
def api(monkeypatch):
    monkeypatch.setattr(openai_api, "RETRY_WAIT_S", 0)
    AgentApi.status, AgentApi.calls = 200, []
    server = ThreadingHTTPServer(("127.0.0.1", 0), AgentApi)
    threading.Thread(target=server.serve_forever, daemon=True).start()
    yield f"http://127.0.0.1:{server.server_address[1]}/v1"
    server.shutdown()


def test_the_command_plays_the_first_games_through_the_api_and_writes_the_records_and_the_summary(api, tmp_path,
                                                                                                  monkeypatch):
    monkeypatch.setenv("TEST_API_KEY", "secret")
    output = tmp_path / "results.json"
    argv = ["--base-url", api, "--model", "agent", "--api-key-env", "TEST_API_KEY", "--limit", "3", "--workers", "2",
            "--output", str(output)]
    assert command.main(argv) == 0
    results = json.loads(output.read_text(encoding="utf-8"))
    expected = [benchmark.run_item(i, AlchemyAgent()) for i in benchmark.load_items()[:3]]
    assert [r["id"] for r in results["records"]] == ["easy/0", "medium/1", "hard/2"]
    usage = {"usage": [{"output_tokens": 1}] * 30, "game_over_usage": {"output_tokens": 1}}
    assert [r["result"] for r in results["records"]] == json.loads(json.dumps([{**r, **usage} for r in expected]))
    assert results["counts"] == {"games": 3, "scored": 3, "errors": 0}
    assert results["config"] == {"base_url": api, "model": "agent"}
    assert results["summary"] == json.loads(json.dumps(benchmark.summarize(expected)))
    assert len(AgentApi.calls) == 3 * 31 and {c["path"] for c in AgentApi.calls} == {"/v1/chat/completions"}
    assert {c["authorization"] for c in AgentApi.calls} == {"Bearer secret"}
    assert {c["body"]["model"] for c in AgentApi.calls} == {"agent"}


def test_a_failed_call_gives_an_error_record_and_the_exit_code_1(api, tmp_path):
    AgentApi.status = 503
    output = tmp_path / "results.json"
    assert command.main(["--base-url", api, "--model", "agent", "--limit", "1", "--output", str(output)]) == 1
    results = json.loads(output.read_text(encoding="utf-8"))
    assert results["counts"] == {"games": 1, "scored": 0, "errors": 1} and results["summary"] is None
    (record,) = results["records"]
    assert record["status"] == "error" and record["error"].startswith("HTTP 503") and len(AgentApi.calls) == 3


def test_the_command_plays_the_agent_with_no_api_and_a_compact_game_keeps_its_sessions(tmp_path):
    output = tmp_path / "results.json"
    agent = AlchemyAgent()
    assert command.main(["--base-url", "unused", "--model", "agent", "--output", str(output)], agent) == 0
    results = json.loads(output.read_text(encoding="utf-8"))
    assert results["counts"] == {"games": 150, "scored": 150, "errors": 0}
    assert list(results["summary"]["levels"]) == ["easy", "medium", "hard", "hardcore", "hardcore_compact"]
    compact = results["records"][91]["result"]
    assert compact == json.loads(json.dumps(benchmark.run_item(item("hardcore_compact", 91), AlchemyAgent())))
    assert len(compact["sessions"]) == 30 and len(agent.sessions) == 120 + 30 * 30
