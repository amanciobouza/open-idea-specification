class OISError(ValueError):
    def __init__(self, code, message, path=''):
        super().__init__(f'{code}: {message}')
        self.diagnostic = diagnostic(code, path, message)


def diagnostic(code, path, message):
    return {'code': code, 'path': str(path), 'message': message}


def require(condition, code, message, path=''):
    if not condition:
        raise OISError(code, message, path)
