module.exports = {
    "organizationId": "",
    "key": "",
    "host": "",
    "sources": [
        {
            "array": "files",
            "object": {
                "name": "index.html",
                "path": "/docs/api",
                "pathname": "/docs/api/index.html",
                "src": "{{./docs/index.html}}",
                "host": [
                    "*"
                ],
                "directory": "api",
                "content-type": "{{content-type}}",
                "public": "true"
            }
        }
    ]
};