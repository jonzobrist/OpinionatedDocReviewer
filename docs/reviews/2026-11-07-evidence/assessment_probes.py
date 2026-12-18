"""Assessment-only characterization probes, not intended security contracts."""
import json
from test_meta_reviews import _seed_review_data
from app.api.meta_reviews import _build_sections, _clean_sections_for_comments
from app.reviews.worker import trim_content


def test_characterize_document_acl_bypass(client, monkeypatch):
    admin = {"X-Tenant-Id": "assessment-acl"}
    version, job = _seed_review_data(client, admin, monkeypatch)
    created = client.post('/api/admin/users', headers=admin, json={
        'name': 'Unprivileged', 'email': 'reader@example.com',
        'role': 'default', 'is_active': True})
    assert created.status_code == 201
    reader = {**admin, 'X-User-Email': 'reader@example.com'}
    denied = client.get(f"/api/documents/{version['document_id']}", headers=reader)
    assert denied.status_code == 403
    monkeypatch.setattr('app.reviews.meta_reviewer.generate_completion', lambda _: json.dumps([{
        'content': 'Confidential synthesis', 'category': 'clarity',
        'priority': 'medium', 'impact': 'medium', 'effort': 'low',
        'confidence': 0.9}]))
    payload = {'document_version_id': version['id'], 'review_job_id': job['id']}
    made = client.post('/api/meta-reviews', headers=reader, json=payload)
    assert made.status_code == 201, made.text
    read = client.get('/api/meta-reviews/latest', headers=reader, params=payload)
    assert read.status_code == 200, read.text
    assert read.json()['comments']
    ensured = client.post('/api/meta-reviews/ensure', headers=reader, json=payload)
    assert ensured.status_code == 200, ensured.text
    print('ACL probe: document GET=403; meta create=201, latest=200, ensure=200')
    from app.core.config import settings
    monkeypatch.setattr(settings, 'META_VERDICT_USE_LLM', True)
    calls = []
    def verdict(prompt):
        calls.append(prompt)
        return json.dumps({'verdict': 'review_needed', 'bottom_line': 'Check the wording.', 'top_blockers': []})
    monkeypatch.setattr('app.api.meta_reviews.generate_completion', verdict)
    for _ in range(2):
        assert client.get('/api/meta-reviews/latest', headers=admin, params=payload).status_code == 200
    assert len(calls) == 2
    print('Read-side inference probe: 2 identical latest GETs caused 2 verdict provider calls')


def test_characterize_unreviewed_tail_marked_clean():
    content = '# Start\n' + ('x' * 12500) + '\n\n# Unreviewed Tail\nA consequential claim.'
    reviewed = trim_content(content)
    assert len(reviewed) == 12000
    assert 'Unreviewed Tail' not in reviewed
    clean = _clean_sections_for_comments(_build_sections(content), [])
    assert 'Unreviewed Tail' in clean
    print('Coverage probe: excluded tail classified clean by section helper')
